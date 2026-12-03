// GitHub service: the GitHub CLI (gh) integration layer.
//
// Responsibilities:
//   - Manage multiple repos, each with its own encrypted PAT (AES-GCM, key
//     derived from FLEET_TOKEN). Tokens never leave the master.
//   - Wrap `gh` subprocess calls for repos, PRs, issues, workflows, releases.
//   - Sync GitHub issues <-> Computera tasks bidirectionally.
//   - Track open PRs and their check/review state for the dashboard.
//   - Provide a `getClient()` shim so the existing routes/github.js keeps working
//     (it expects an Octokit-like client; we back it with gh subprocess calls).
//
// Security model:
//   - `gh auth login` runs once on the master; tokens are stored encrypted.
//   - Workers never call gh directly; they go through the fleet proxy
//     (POST /api/fleet/run -> master forwards to the gh subprocess).
//   - Per-repo tokens are scoped minimally (repo, workflow, admin:repo_hook).
import { spawn } from 'child_process';
import crypto from 'crypto';
import { config } from '../config/env.js';

const SYNC_INTERVAL_MS = config.GITHUB_SYNC_INTERVAL_MS || 300000;

// Derive a 32-byte AES key from FLEET_TOKEN. The token is the fleet's shared
// secret; using it as the KDF input means a stolen database alone cannot
// decrypt the PATs without also knowing the fleet token.
function deriveKey() {
  return crypto.createHash('sha256').update(`computera-gh:${config.FLEET_TOKEN}`).digest();
}

function encrypt(plaintext) {
  if (!plaintext) return '';
  const key = deriveKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('hex'), tag.toString('hex'), enc.toString('hex')].join(':');
}

function decrypt(blob) {
  if (!blob) return '';
  try {
    const [ivHex, tagHex, dataHex] = String(blob).split(':');
    if (!ivHex || !tagHex || !dataHex) return '';
    const key = deriveKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

// Run a `gh` subprocess and capture stdout. `args` is an array of arguments.
function runGh(args, { cwd, env, timeoutMs = 60000 } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let child;
    try {
      child = spawn('gh', args, {
        cwd: cwd || process.cwd(),
        env: env || process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      return resolve({ ok: false, error: err.message });
    }
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGTERM'); } catch { /* already gone */ }
      resolve({ ok: false, error: `gh timed out after ${Math.round(timeoutMs / 1000)}s` });
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (c) => { stderr += c; if (stderr.length > 20000) stderr = stderr.slice(-20000); });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, error: `gh spawn error: ${err.message}` });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        let parsed;
        try { parsed = stdout.trim() ? JSON.parse(stdout) : {}; } catch { parsed = { raw: stdout }; }
        resolve({ ok: true, data: parsed, raw: stdout });
      } else {
        resolve({ ok: false, error: stderr.trim() || `gh exited ${code}`, code });
      }
    });
  });
}

export class GitHubService {
  constructor(fleet) {
    this.fleet = fleet;
    this.storeGetTaskByGitHub = null;
    this._syncTimer = null;
    this._ghAvailable = null;
  }

  // Are there any per-repo credentials stored? Used so the integration works
  // even with no global GITHUB_TOKEN (per-repo tokens only).
  hasRepos() {
    try {
      const db = this._db();
      if (!db) return false;
      return db.prepare('SELECT COUNT(*) AS n FROM github_repos').get().n > 0;
    } catch { return false; }
  }

  // Is the GitHub integration usable at all? True when a global token/owner is
  // set OR at least one repo with its own token has been configured.
  isConfigured() {
    if (this._ghAvailable !== null) return this._ghAvailable;
    this._ghAvailable = !!(config.GITHUB_TOKEN || config.GITHUB_OWNER || this.hasRepos());
    return this._ghAvailable;
  }

  // Build the child-process env for a gh call. If the repo has its own
  // encrypted token, it is injected as GH_TOKEN/GITHUB_TOKEN for that call
  // only; otherwise the ambient gh auth (process.env) is used. Tokens never
  // leave the master process.
  _envForRepo(owner, repo) {
    if (!owner || !repo) return process.env;
    const token = this.getTokenForRepo(owner, repo);
    if (!token) return process.env;
    return { ...process.env, GH_TOKEN: token, GITHUB_TOKEN: token };
  }

  // The routes/github.js expects an Octokit-like client. We provide a shim that
  // maps each method to a gh subprocess call, injecting the per-repo token.
  getClient() {
    const svc = this;
    return {
      async listUserRepos() {
        const r = await runGh(['api', 'user/repos', '--paginate', '--jq', '.[] | {id,name,full_name,private,description,html_url,default_branch,updated_at}']);
        if (!r.ok) throw new Error(r.error);
        return r.raw.trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      },
      async createRepo(owner, opts) {
        const r = await runGh(['repo', 'create', `${owner}/${opts.name}`, ...(opts.private ? ['--private'] : ['--public']), ...(opts.description ? ['--description', opts.description] : []), ...(opts.auto_init ? ['--add-readme'] : [])], { env: svc._envForRepo(owner, opts.name) });
        if (!r.ok) throw new Error(r.error);
        return r.data;
      },
      async forkRepo(owner, repo, opts) {
        const args = ['repo', 'fork', `${owner}/${repo}`];
        if (opts.organization) args.push('--org', opts.organization);
        if (opts.name) args.push('--fork-name', opts.name);
        const r = await runGh(args, { env: svc._envForRepo(owner, repo) });
        if (!r.ok) throw new Error(r.error);
        return r.data;
      },
      async listPRs(owner, repo, opts = {}) {
        const r = await runGh(['pr', 'list', '--repo', `${owner}/${repo}`, '--state', opts.state || 'open', '--json', 'number,title,html_url,user,draft,state,head,base,updated_at,merged_at', ...(opts.per_page ? ['--limit', String(opts.per_page)] : [])], { env: svc._envForRepo(owner, repo) });
        if (!r.ok) throw new Error(r.error);
        return Array.isArray(r.data) ? r.data : [];
      },
      async createPR(owner, repo, opts) {
        const r = await runGh(['pr', 'create', '--repo', `${owner}/${repo}`, '--title', opts.title, '--body', opts.body || '', '--head', opts.head, '--base', opts.base, ...(opts.draft ? ['--draft'] : [])], { env: svc._envForRepo(owner, repo) });
        if (!r.ok) throw new Error(r.error);
        return { html_url: r.raw.trim(), number: null };
      },
      async mergePR(owner, repo, number, opts = {}) {
        const r = await runGh(['pr', 'merge', String(number), '--repo', `${owner}/${repo}`, `--${opts.merge_method || 'squash'}`, '--auto'], { env: svc._envForRepo(owner, repo) });
        if (!r.ok) throw new Error(r.error);
        return { merged: true, method: opts.merge_method || 'squash' };
      },
      async listIssues(owner, repo, opts = {}) {
        const r = await runGh(['issue', 'list', '--repo', `${owner}/${repo}`, '--state', opts.state || 'open', '--json', 'number,title,html_url,user,labels,state,updated_at', ...(opts.per_page ? ['--limit', String(opts.per_page)] : [])], { env: svc._envForRepo(owner, repo) });
        if (!r.ok) throw new Error(r.error);
        return Array.isArray(r.data) ? r.data : [];
      },
      async getIssue(owner, repo, number) {
        const r = await runGh(['issue', 'view', String(number), '--repo', `${owner}/${repo}`, '--json', 'number,title,body,html_url,user,labels,state,updated_at'], { env: svc._envForRepo(owner, repo) });
        if (!r.ok) throw new Error(r.error);
        return r.data;
      },
      async createIssue(owner, repo, opts) {
        const args = ['issue', 'create', '--repo', `${owner}/${repo}`, '--title', opts.title];
        if (opts.body) args.push('--body', opts.body);
        for (const l of (opts.labels || [])) args.push('--label', l);
        for (const a of (opts.assignees || [])) args.push('--assignee', a);
        const r = await runGh(args, { env: svc._envForRepo(owner, repo) });
        if (!r.ok) throw new Error(r.error);
        return { html_url: r.raw.trim() };
      },
      async updateIssue(owner, repo, number, opts) {
        const args = ['issue', 'edit', String(number), '--repo', `${owner}/${repo}`];
        for (const l of (opts.labels || [])) args.push('--add-label', l);
        const r = await runGh(args, { env: svc._envForRepo(owner, repo) });
        if (!r.ok) throw new Error(r.error);
        return r.data;
      },
      async addComment(owner, repo, number, body) {
        const r = await runGh(['issue', 'comment', String(number), '--repo', `${owner}/${repo}`, '--body', body], { env: svc._envForRepo(owner, repo) });
        if (!r.ok) throw new Error(r.error);
        return { html_url: r.raw.trim() };
      },
      async runWorkflow(owner, repo, workflow, opts = {}) {
        const args = ['workflow', 'run', workflow, '--repo', `${owner}/${repo}`];
        if (opts.ref) args.push('--ref', opts.ref);
        for (const [k, v] of Object.entries(opts.inputs || {})) args.push('-f', `${k}=${v}`);
        const r = await runGh(args, { env: svc._envForRepo(owner, repo) });
        if (!r.ok) throw new Error(r.error);
        return { dispatched: true };
      },
      async createRelease(owner, repo, tag, opts = {}) {
        const args = ['release', 'create', tag, '--repo', `${owner}/${repo}`, '--title', opts.title || tag];
        if (opts.notes) args.push('--notes', opts.notes);
        if (opts.target) args.push('--target', opts.target);
        const r = await runGh(args, { env: svc._envForRepo(owner, repo) });
        if (!r.ok) throw new Error(r.error);
        return { html_url: r.raw.trim() };
      },
      async getPRChecks(owner, repo, number) {
        const r = await runGh(['pr', 'checks', String(number), '--repo', `${owner}/${repo}`, '--json', 'name,state,bucket'], { env: svc._envForRepo(owner, repo) });
        if (!r.ok) return [];
        return Array.isArray(r.data) ? r.data : [];
      },
      async getPRReviews(owner, repo, number) {
        const r = await runGh(['api', `repos/${owner}/${repo}/pulls/${number}/reviews`, '--jq', '.[] | {state,user:.user.login,submitted_at}'], { env: svc._envForRepo(owner, repo) });
        if (!r.ok) return [];
        return r.raw.trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      },
    };
  }

  // ---- Multi-repo management (encrypted per-repo tokens) ----

  listRepos() {
    const db = this._db();
    return db.prepare('SELECT id, owner, name, default_branch, permissions, created_at, updated_at FROM github_repos ORDER BY owner, name').all();
  }

  addRepo({ owner, name, token, default_branch = 'main', permissions = 'issues,prs' }) {
    const db = this._db();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO github_repos (id, owner, name, token_encrypted, default_branch, permissions, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(owner, name) DO UPDATE SET
        token_encrypted = excluded.token_encrypted,
        default_branch = excluded.default_branch,
        permissions = excluded.permissions,
        updated_at = excluded.updated_at
    `).run(id, owner, name, encrypt(token || ''), default_branch, permissions, now, now);
    this._ghAvailable = null; // re-evaluate isConfigured() (a repo now exists)
    return this.listRepos().find(r => r.owner === owner && r.name === name);
  }

  removeRepo(id) {
    const db = this._db();
    const r = db.prepare('DELETE FROM github_repos WHERE id = ?').run(id);
    this._ghAvailable = null; // re-evaluate isConfigured()
    return !!r.changes;
  }

  // Resolve the decrypted token for a repo (never leaves the master).
  getTokenForRepo(owner, name) {
    const db = this._db();
    const row = db.prepare('SELECT token_encrypted FROM github_repos WHERE owner = ? AND name = ?').get(owner, name);
    if (!row) return config.GITHUB_TOKEN || '';
    return decrypt(row.token_encrypted) || config.GITHUB_TOKEN || '';
  }

  _db() {
    return globalThis.__computeraDb;
  }

  // ---- Issue <-> Task sync ----

  async syncIssue(owner, repo, issueNumber) {
    const gh = this.getClient();
    const issue = await gh.getIssue(owner, repo, issueNumber);
    const existing = this.storeGetTaskByGitHub
      ? this.storeGetTaskByGitHub(owner, repo, issueNumber)
      : null;
    if (existing) return { task: existing, created: false };

    const { createTask } = await import('../tasks-db.js');
    const task = createTask({
      title: `[${repo}] ${issue.title}`.slice(0, 200),
      description: `GitHub Issue: ${issue.html_url}\n\n${issue.body || ''}`,
      agent: 'it',
      priority: (issue.labels || []).some(l => (l.name || l) === 'priority:high') ? 'high' : 'medium',
      tags: `github,${repo},issue-${issue.number},${(issue.labels || []).map(l => l.name || l).join(',')}`,
      needs: 'any',
      github_owner: owner,
      github_repo: repo,
      github_issue_number: issueNumber,
      github_url: issue.html_url,
    });

    try {
      await gh.updateIssue(owner, repo, issueNumber, {
        labels: [...(issue.labels || []).map(l => l.name || l), 'computera:synced'].filter(Boolean),
      });
    } catch { /* label may already exist */ }

    if (this.fleet && task) {
      try { await this.fleet.dispatch(task.id); } catch { /* dispatch best effort */ }
    }
    this._logSync(owner, repo, 'issue_synced', `issue #${issueNumber} -> task ${task.id.slice(0, 8)}`);
    return { task, created: true };
  }

  // Bidirectional: a PR comment from a human is ingested as sprint feed.
  async ingestPRComment(owner, repo, prNumber, comment) {
    const { addSprintFeed, listSprints } = await import('../sprints-db.js');
    const sprints = listSprints(10).filter(s => s.status === 'running' || s.status === 'review');
    if (sprints.length) {
      addSprintFeed(sprints[0].id, 'comment', `PR #${prNumber} comment from ${comment.user?.login || 'human'}: ${String(comment.body || '').slice(0, 200)}`, { detail: comment.body || '' });
      return { ingested: true, sprintId: sprints[0].id };
    }
    return { ingested: false };
  }

  // Post a sprint result back as a PR comment.
  async postSprintResult(owner, repo, prNumber, sprintId, result) {
    const gh = this.getClient();
    const body = `## Sprint ${sprintId.slice(0, 8)} result\n\n${String(result).slice(0, 4000)}`;
    return gh.addComment(owner, repo, prNumber, body);
  }

  // ---- PR tracking ----

  async trackPRs(owner, repo, state = 'open') {
    const gh = this.getClient();
    const prs = await gh.listPRs(owner, repo, { state, per_page: 50 });
    const db = this._db();
    const now = new Date().toISOString();
    for (const pr of prs) {
      const checks = await gh.getPRChecks(owner, repo, pr.number).catch(() => []);
      const reviews = await gh.getPRReviews(owner, repo, pr.number).catch(() => []);
      const reviewState = reviews.length ? reviews[reviews.length - 1].state : '';
      db.prepare(`
        INSERT INTO github_pr_tracker (id, repo_id, owner, repo, number, title, state, head, base, html_url, checks, review_state, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner, repo, number) DO UPDATE SET
          title = excluded.title, state = excluded.state, head = excluded.head, base = excluded.base,
          html_url = excluded.html_url, checks = excluded.checks, review_state = excluded.review_state, updated_at = excluded.updated_at
      `).run(
        crypto.randomUUID(), null, owner, repo, pr.number, pr.title || '', pr.state || state,
        pr.head?.ref || '', pr.base?.ref || '', pr.html_url || '',
        JSON.stringify(checks), reviewState, now, now,
      );
    }
    return db.prepare('SELECT * FROM github_pr_tracker WHERE owner = ? AND repo = ? ORDER BY updated_at DESC').all(owner, repo);
  }

  listTrackedPRs(owner, repo) {
    const db = this._db();
    if (owner && repo) {
      return db.prepare('SELECT * FROM github_pr_tracker WHERE owner = ? AND repo = ? ORDER BY updated_at DESC').all(owner, repo);
    }
    return db.prepare('SELECT * FROM github_pr_tracker ORDER BY updated_at DESC LIMIT 100').all();
  }

  // ---- Sync engine ----

  startSync() {
    if (this._syncTimer) return;
    const tick = async () => {
      const repos = this.listRepos();
      for (const r of repos) {
        try {
          const gh = this.getClient();
          const issues = await gh.listIssues(r.owner, r.name, { state: 'open', per_page: 30 });
          for (const issue of issues) {
            const labels = (issue.labels || []).map(l => l.name || l);
            if (labels.includes('computera:ready') && !labels.includes('computera:synced')) {
              await this.syncIssue(r.owner, r.name, issue.number);
            }
          }
          await this.trackPRs(r.owner, r.name, 'open');
        } catch (err) {
          this._logSync(r.owner, r.name, 'sync_error', err.message);
        }
      }
    };
    tick().catch(() => {});
    this._syncTimer = setInterval(tick, SYNC_INTERVAL_MS);
    this._syncTimer.unref?.();
  }

  stopSync() {
    if (this._syncTimer) {
      clearInterval(this._syncTimer);
      this._syncTimer = null;
    }
  }

  _logSync(owner, repo, kind, detail) {
    const db = this._db();
    if (!db) return;
    try {
      db.prepare('INSERT INTO github_sync_log (id, owner, repo, kind, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(crypto.randomUUID(), owner, repo, kind, String(detail).slice(0, 500), new Date().toISOString());
    } catch { /* best effort */ }
  }
}

export { encrypt, decrypt, runGh };