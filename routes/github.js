import express from 'express';
import crypto from 'crypto';
import { config } from '../config/env.js';

export function createGithubRoutes(githubService) {
  const router = express.Router();

  if (!githubService.isConfigured()) {
    router.all('*', (req, res) => res.status(503).json({ error: 'GitHub not configured' }));
    return router;
  }

  const gh = githubService.getClient();

  // Repos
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

  // Stats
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
      const synced = issues.filter(i => i.labels.some(l => l.name === 'computera:synced')).length;
      res.json({ openPRs: prs.length, mergedPRs30d: merged30d, openIssues: issues.length, syncedIssues: synced });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // PRs
  router.get('/prs', async (req, res) => {
    try {
      const { owner, repo, state = 'open' } = req.query;
      if (!owner || !repo) return res.status(400).json({ error: 'owner and repo required' });
      const prs = await gh.listPRs(owner, repo, { state });
      res.json({ prs: prs.map(p => ({
        number: p.number, title: p.title, html_url: p.html_url, user: p.user,
        draft: p.draft, state: p.state, head: p.head.ref, base: p.base.ref,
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

  // Issues
  router.get('/issues', async (req, res) => {
    try {
      const { owner, repo, state = 'open' } = req.query;
      if (!owner || !repo) return res.status(400).json({ error: 'owner and repo required' });
      const issues = await gh.listIssues(owner, repo, { state });
      res.json({ issues: issues.map(i => ({
        number: i.number, title: i.title, html_url: i.html_url, user: i.user,
        labels: i.labels.map(l => l.name), state: i.state, updated_at: i.updated_at,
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

  router.post('/issues/sync', async (req, res) => {
    try {
      const { owner, repo, issueNumber } = req.body;
      if (!owner || !repo || !issueNumber) return res.status(400).json({ error: 'owner, repo, issueNumber required' });
      const issue = await gh.getIssue(owner, repo, issueNumber);

      const task = createTask({
        title: `[${repo}] ${issue.title}`,
        description: `GitHub Issue: ${issue.html_url}\n\n${issue.body || ''}`,
        agent: 'it',
        priority: issue.labels.some(l => l.name === 'priority:high') ? 'high' : 'medium',
        tags: `github,${repo},issue-${issue.number},${issue.labels.map(l => l.name).join(',')}`,
        needs: 'any',
        github_owner: owner, github_repo: repo, github_issue_number: issueNumber, github_url: issue.html_url,
      });

      await gh.updateIssue(owner, repo, issueNumber, { labels: [...issue.labels.map(l => l.name), 'computera:synced'].filter(Boolean) });

      if (githubService.fleet && task) {
        await githubService.fleet.dispatch(task.id);
      }

      res.json({ task });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // Webhook for real-time sync
  router.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
    if (!config.GITHUB_WEBHOOK_SECRET) return res.status(401).json({ error: 'Webhook not configured' });
    const sig = req.headers['x-hub-signature-256'];
    const expected = 'sha256=' + crypto.createHmac('sha256', config.GITHUB_WEBHOOK_SECRET).update(req.body).digest('hex');
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return res.status(401).json({ error: 'Invalid signature' });

    const event = req.headers['x-github-event'];
    const payload = JSON.parse(req.body);

    if (event === 'issues' && ['opened', 'labeled'].includes(payload.action) && payload.issue.labels.some(l => l.name === 'computera:ready')) {
      const { issue, repository } = payload;
      const task = createTask({
        title: `[${repository.name}] ${issue.title}`,
        description: `GitHub Issue: ${issue.html_url}\n\n${issue.body || ''}`,
        agent: 'it', priority: issue.labels.some(l => l.name === 'priority:high') ? 'high' : 'medium',
        tags: `github,${repository.name},issue-${issue.number},${issue.labels.map(l => l.name).join(',')}`,
        needs: 'any', github_owner: repository.owner.login, github_repo: repository.name, github_issue_number: issue.number, github_url: issue.html_url,
      });
      await gh.updateIssue(repository.owner.login, repository.name, issue.number, { labels: [...issue.labels.map(l => l.name), 'computera:synced'].filter(Boolean) });
      if (githubService.fleet && task) await githubService.fleet.dispatch(task.id);
    }
    res.json({ received: true });
  });

  return router;
}