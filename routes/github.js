import express from 'express';
import crypto from 'crypto';
import { config } from '../config/env.js';

export function createGithubRoutes(githubService) {
  const router = express.Router();

  const gh = githubService.getClient();

  // ---- Multi-repo management (encrypted per-repo tokens) ----
  // Always available: these endpoints manage the per-repo credential store and
  // must work even before any global token / repo exists (bootstrapping).
  router.get('/manage/repos', (req, res) => {
    try {
      res.json({ repos: githubService.listRepos() });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  router.post('/manage/repos', (req, res) => {
    try {
      const { owner, name, token, default_branch, permissions } = req.body;
      if (!owner || !name) return res.status(400).json({ error: 'owner and name required' });
      const repo = githubService.addRepo({ owner, name, token, default_branch, permissions });
      res.status(201).json({ repo });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  router.delete('/manage/repos/:id', (req, res) => {
    try {
      const removed = githubService.removeRepo(req.params.id);
      if (!removed) return res.status(404).json({ error: 'repo not found' });
      res.json({ success: true, id: req.params.id });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // Everything below needs a usable gh client (global token/owner or >=1 repo).
  router.use((req, res, next) => {
    if (githubService.isConfigured()) return next();
    return res.status(503).json({ error: 'GitHub not configured' });
  });

  // ---- Repos (user-visible) ----
  router.get('/repos', async (req, res) => {
    try {
      const repos = await gh.listUserRepos({ affiliation: 'owner,collaborator,organization_member' });
      res.json({ repos: repos.map(r => ({
        id: r.id, name: r.name, full_name: r.full_name, private: r.private,
        description: r.description, html_url: r.html_url,
        default_branch: r.default_branch, updated_at: r.updated_at,
      })) });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  router.post('/repos', async (req, res) => {
    try {
      const { name, description, private: isPrivate, auto_init } = req.body;
      const repo = await gh.createRepo(config.GITHUB_OWNER, { name, description, private: isPrivate, auto_init });
      res.status(201).json({ repo });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  router.post('/repos/fork', async (req, res) => {
    try {
      const { source_repo, organization, name } = req.body;
      const [owner, repo] = source_repo.split('/');
      const fork = await gh.forkRepo(owner, repo, { organization, name });
      res.status(201).json({ repo: fork });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // ---- Stats ----
  router.get('/stats', async (req, res) => {
    try {
      const { owner, repo } = req.query;
      if (!owner || !repo) return res.status(400).json({ error: 'owner and repo required' });
      const [prs, issues, merged] = await Promise.all([
        gh.listPRs(owner, repo, { state: 'open' }),
        gh.listIssues(owner, repo, { state: 'open' }),
        gh.listPRs(owner, repo, { state: 'closed', per_page: 100 }),
      ]);
      const merged30d = merged.filter(p => p.merged_at && Date.now() - new Date(p.merged_at) < 30 * 86400000).length;
      const synced = issues.filter(i => (i.labels || []).some(l => (l.name || l) === 'computera:synced')).length;
      res.json({ openPRs: prs.length, mergedPRs30d: merged30d, openIssues: issues.length, syncedIssues: synced });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // ---- PRs ----
  router.get('/prs', async (req, res) => {
    try {
      const { owner, repo, state = 'open' } = req.query;
      if (!owner || !repo) return res.status(400).json({ error: 'owner and repo required' });
      const prs = await gh.listPRs(owner, repo, { state });
      res.json({ prs: prs.map(p => ({
        number: p.number, title: p.title, html_url: p.html_url, user: p.user,
        draft: p.draft, state: p.state, head: p.head, base: p.base,
        updated_at: p.updated_at, merged_at: p.merged_at,
      })) });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  router.post('/prs', async (req, res) => {
    try {
      const { owner, repo, title, body, head, base, draft } = req.body;
      if (!owner || !repo || !title || !head || !base) return res.status(400).json({ error: 'owner, repo, title, head, base required' });
      const pr = await gh.createPR(owner, repo, { title, body, head, base, draft });
      res.status(201).json({ pr });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  router.post('/prs/:number/merge', async (req, res) => {
    try {
      const { owner, repo } = req.body;
      const { number } = req.params;
      if (!owner || !repo) return res.status(400).json({ error: 'owner and repo required' });
      const result = await gh.mergePR(owner, repo, number, { merge_method: req.body.merge_method || 'squash' });
      res.json({ merge: result });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // ---- PR tracking (cached state for dashboard) ----
  router.get('/prs/tracked', (req, res) => {
    try {
      const { owner, repo } = req.query;
      res.json({ prs: githubService.listTrackedPRs(owner, repo) });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  router.post('/prs/track', async (req, res) => {
    try {
      const { owner, repo, state } = req.body;
      if (!owner || !repo) return res.status(400).json({ error: 'owner and repo required' });
      const prs = await githubService.trackPRs(owner, repo, state || 'open');
      res.json({ prs });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // ---- Issues ----
  router.get('/issues', async (req, res) => {
    try {
      const { owner, repo, state = 'open' } = req.query;
      if (!owner || !repo) return res.status(400).json({ error: 'owner and repo required' });
      const issues = await gh.listIssues(owner, repo, { state });
      res.json({ issues: issues.map(i => ({
        number: i.number, title: i.title, html_url: i.html_url, user: i.user,
        labels: (i.labels || []).map(l => l.name || l), state: i.state, updated_at: i.updated_at,
      })) });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  router.post('/issues', async (req, res) => {
    try {
      const { owner, repo, title, body, labels, assignees } = req.body;
      if (!owner || !repo || !title) return res.status(400).json({ error: 'owner, repo, title required' });
      const issue = await gh.createIssue(owner, repo, {
        title, body, labels: labels?.split(',').map(s => s.trim()) || [],
        assignees: assignees?.split(',').map(s => s.trim()) || [],
      });
      res.status(201).json({ issue });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // Sync a single issue -> task (and dispatch).
  router.post('/issues/sync', async (req, res) => {
    try {
      const { owner, repo, issueNumber } = req.body;
      if (!owner || !repo || !issueNumber) return res.status(400).json({ error: 'owner, repo, issueNumber required' });
      const result = await githubService.syncIssue(owner, repo, issueNumber);
      res.json(result);
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // ---- Sprint -> PR: one-click create a PR from a sprint ----
  router.post('/sprints/:sprintId/pr', async (req, res) => {
    try {
      const { owner, repo, head, base, title, body } = req.body;
      if (!owner || !repo || !head || !base) return res.status(400).json({ error: 'owner, repo, head, base required' });
      const pr = await gh.createPR(owner, repo, {
        title: title || `Sprint ${req.params.sprintId.slice(0, 8)}`,
        body: body || `Automated PR from sprint ${req.params.sprintId}`,
        head, base,
      });
      // Post the sprint result as a comment on the new PR.
      if (pr.number) {
        const { getSprint, listSprintSteps } = await import('../sprints-db.js');
        const sprint = getSprint(req.params.sprintId);
        if (sprint) {
          const steps = listSprintSteps(req.params.sprintId).filter(s => s.status === 'done');
          const summary = steps.map(s => `- **${s.stage}** (${s.role}): ${String(s.output || '').slice(0, 200)}`).join('\n');
          await gh.addComment(owner, repo, pr.number, `## Sprint ${req.params.sprintId.slice(0, 8)}\n\n**Goal:** ${sprint.goal}\n\n${summary}`);
        }
      }
      res.status(201).json({ pr });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // ---- Workflow dispatch (CI/CD from sprint completion) ----
  router.post('/workflows/dispatch', async (req, res) => {
    try {
      const { owner, repo, workflow, ref, inputs } = req.body;
      if (!owner || !repo || !workflow) return res.status(400).json({ error: 'owner, repo, workflow required' });
      const result = await gh.runWorkflow(owner, repo, workflow, { ref, inputs });
      res.json(result);
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // ---- Release automation (gh release create with generated notes) ----
  router.post('/releases', async (req, res) => {
    try {
      const { owner, repo, tag, title, notes, target, sprintId } = req.body;
      if (!owner || !repo || !tag) return res.status(400).json({ error: 'owner, repo, tag required' });
      let releaseNotes = notes;
      if (!releaseNotes && sprintId) {
        const { getSprint, listSprintSteps } = await import('../sprints-db.js');
        const sprint = getSprint(sprintId);
        if (sprint) {
          const steps = listSprintSteps(sprintId).filter(s => s.status === 'done');
          releaseNotes = `## ${sprint.goal}\n\n` + steps.map(s => `- ${s.stage}: ${String(s.output || '').slice(0, 300)}`).join('\n');
        }
      }
      const result = await gh.createRelease(owner, repo, tag, { title, notes: releaseNotes, target });
      res.status(201).json({ release: result });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // ---- Webhook for real-time sync ----
  router.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
    if (!config.GITHUB_WEBHOOK_SECRET) return res.status(401).json({ error: 'Webhook not configured' });
    const sig = req.headers['x-hub-signature-256'];
    const expected = 'sha256=' + crypto.createHmac('sha256', config.GITHUB_WEBHOOK_SECRET).update(req.body).digest('hex');
    if (!sig || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return res.status(401).json({ error: 'Invalid signature' });

    const event = req.headers['x-github-event'];
    const payload = JSON.parse(req.body);

    if (event === 'issues' && ['opened', 'labeled'].includes(payload.action) && payload.issue.labels.some(l => l.name === 'computera:ready')) {
      await githubService.syncIssue(payload.repository.owner.login, payload.repository.name, payload.issue.number);
    }

    // Human PR comments -> sprint feed (bidirectional).
    if (event === 'issue_comment' && payload.action === 'created' && payload.issue.pull_request) {
      await githubService.ingestPRComment(payload.repository.owner.login, payload.repository.name, payload.issue.number, payload.comment);
    }

    res.json({ received: true });
  });

  return router;
}