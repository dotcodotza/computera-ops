# GitHub Integrations

Computera's sprint harness and fleet are extended with the GitHub CLI (`gh`).
This lets the master node open pull requests, merge them after review, turn
GitHub issues into fleet tasks, track PR health, and manage several repositories
— each with its own encrypted token — from one dashboard.

Everything is **native to the existing architecture**: no new runtime
dependency beyond the `gh` binary on the master, no external service, and the
same SQLite master DB.

---

## 1. What was added

| Area | Deliverable | Files |
| --- | --- | --- |
| Foundation | DB schema, encrypted token storage, `gh` runner, routes | `services/storage.js`, `services/github.js`, `runners.js` (`createGhRunner`), `server.js`, `routes/github.js` |
| Sync engine | Issues ↔ Tasks, PR tracking, periodic sync | `services/github.js`, `routes/github.js`, `server.js` (sync timer) |
| Sprint stages | `pr-create`, `pr-merge`, `pr-review` | `sprint.js` (`STAGE_TEMPLATES`, `STAGE_ROLE`, `STAGE_INSTRUCTIONS`) |
| Dashboard | GitHub tab: PR list, issue creator, stats, repo manager | `public/dashboard.html` |
| Multi-repo | Repo selector, per-repo tokens, cross-repo sprints | `services/github.js`, `routes/github.js`, `public/dashboard.html` |
| Security | Master-only tokens, AES-GCM at rest, fleet proxy | `services/github.js`, `runners.js`, `routes/fleet.js` |

---

## 2. Sprint stage actions (native to `sprint.js`)

GitHub operations are first-class sprint stages. A sprint can now open a PR,
review it, merge it, and leave a comment describing what it did.

```js
STAGE_TEMPLATES = {
  // ...
  code:       ['research', 'draft', 'review', 'pr-create', 'pr-merge', 'polish'],
  'github-pr':['research', 'draft', 'pr-review', 'pr-create', 'pr-merge', 'polish'],
};

STAGE_ROLE['pr-create']  = 'pace-maker';
STAGE_ROLE['pr-merge']   = 'orchestrator';
STAGE_ROLE['pr-review']  = 'orchestrator';

STAGE_INSTRUCTIONS['pr-create'] =
  'Create a pull request with the sprint changes. Use `gh pr create --fill --base main`. Report the PR URL and number...';
STAGE_INSTRUCTIONS['pr-merge'] =
  'Merge the pull request after review passes. Use `gh pr merge --auto --squash`. Leave a comment summarising what was merged...';
```

`templateForTask()` automatically selects the `github-pr` template when a task
mentions a PR / merge / GitHub **and** code work, so issue-driven tasks run the
full review → PR → merge pipeline without manual configuration.

The `gh` runner (`createGhRunner` in `runners.js`) executes these stages by
spawning `gh` as a subprocess:

* The stage instruction selects the subcommand (`pr create`, `pr merge`,
  `pr review`, …).
* The prompt is written to **stdin** so long prompts never hit the command-line
  length limit.
* Output is streamed back into the sprint feed as agent events.
* A per-repo token (resolved from the encrypted store via `resolveToken`) is
  injected as `GH_TOKEN`/`GITHUB_TOKEN` for that child process only.

---

## 3. Fleet task dispatch — Issues → Tasks

GitHub issues become Computera tasks automatically.

* **Sync in** — `githubService.syncIssue(owner, repo, n)` reads the issue via
  `gh issue view`, creates a task (`agent: 'it'`, `needs: 'any'`) linked with
  `github_owner` / `github_repo` / `github_issue_number` / `github_url`, labels
  the issue `computera:synced`, and dispatches the task to the fleet.
* **Trigger** — the periodic sync loop picks up issues labelled
  `computera:ready`; the webhook (`/api/github/webhook`) does it in real time.
* **Execute as sprint** — a task tagged `code` / `github` runs the sprint
  pipeline above and the result is posted back as a PR comment
  (`postSprintResult`).
* **Bidirectional** — human PR comments ingested via the webhook
  (`ingestPRComment`) are appended to the running sprint's feed so the AI
  adapts to reviewer feedback.

New task columns (added by migration): `github_owner`, `github_repo`,
`github_issue_number`, `github_url`, `github_pr_number`.

---

## 4. Dashboard UI (`public/dashboard.html`)

A new **GitHub** rail tab provides:

* **PR Tracker** — open PRs with title, author, draft flag, head → base, and
  last update (`/api/github/prs/tracked`).
* **Stats** — open PRs, PRs merged in the last 30 days, open issues, synced
  issues (`/api/github/stats`).
* **Issue Creator** — form to open an issue directly from the dashboard
  (`POST /api/github/issues`).
* **Repo Manager** — add/remove repositories with per-repo tokens
  (`/api/github/manage/repos`).
* **Sprint → PR** — one-click "Create PR from this sprint"
  (`POST /api/github/sprints/:sprintId/pr`), which also posts a sprint summary
  comment on the new PR.
* **Workflow dispatch** and **Release** helpers wired to the sprint result.

---

## 5. Multi-repo management

Computera can work across many repositories. Each repo is stored in the master
DB with its **own encrypted token**:

```jsonc
github_repos: [
  { id: "acme-frontend", owner: "acme", name: "frontend",
    token: "ghp_...", default_branch: "main",    permissions: ["issues","prs","actions"] },
  { id: "acme-api",      owner: "acme", name: "api",
    token: "ghp_...", default_branch: "develop", permissions: ["issues","prs"] },
  { id: "personal-blog", owner: "you",  name: "blog",
    token: "ghp_...", default_branch: "main",    permissions: ["issues","prs","releases"] }
]
```

Tokens are stored **encrypted** (`token_encrypted`) and are only ever decrypted
inside the master to build the child-process env for a `gh` call.

### Cross-repo capabilities

| Capability | `gh` command | Endpoint |
| --- | --- | --- |
| Create repo | `gh repo create` | `POST /api/github/repos` |
| Fork repo | `gh repo fork` | `POST /api/github/repos/fork` |
| Sync fork | `gh repo sync` | (scheduled sprint / `gh` runner) |
| Dispatch workflow | `gh workflow run` | `POST /api/github/workflows/dispatch` |
| Release automation | `gh release create` | `POST /api/github/releases` |

---

## 6. Security model

* `gh auth login` runs **once on the master**; tokens never leave the master.
* Workers never call `gh` directly. They go through the fleet proxy
  (`POST /api/fleet/run` → master forwards to the `gh` subprocess), so the
  token stays on the master.
* Per-repo tokens are stored **encrypted at rest** with AES-256-GCM. The key is
  derived from `FLEET_TOKEN`
  (`sha256("computera-gh:" + FLEET_TOKEN)`), so a leaked database alone cannot
  decrypt the PATs without the fleet secret.
* The token is injected into a `gh` child process only for the duration of that
  call (`GH_TOKEN` / `GITHUB_TOKEN`), never persisted in plaintext, never
  returned by the API.
* Recommended minimal scopes per repo: `repo`, `workflow`,
  `admin:repo_hook`.
* Webhook requests are verified with an HMAC-SHA256 signature
  (`GITHUB_WEBHOOK_SECRET`) using a constant-time comparison.

---

## 7. Configuration (`.env`)

```ini
# Global fallback (optional if every repo carries its own token)
GITHUB_TOKEN=
GITHUB_OWNER=

# Comma-separated repo list (optional convenience seed)
GITHUB_REPOS=

# Webhook HMAC secret (enables real-time issue/PR sync)
GITHUB_WEBHOOK_SECRET=

# Issue <-> task + PR-tracker poll interval (ms, default 300000 = 5 min)
GITHUB_SYNC_INTERVAL_MS=300000
```

The integration is considered **configured** when a global `GITHUB_TOKEN` /
`GITHUB_OWNER` is set **or** at least one repo has been added through
`/api/github/manage/repos`.

---

## 8. API reference (`/api/github`)

Multi-repo management (always available, no global token required):

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/manage/repos` | List configured repos (tokens never included) |
| POST | `/manage/repos` | Add/update a repo + encrypted token |
| DELETE | `/manage/repos/:id` | Remove a repo |

`gh`-backed (require a global token/owner or ≥1 configured repo):

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/repos` | List the authenticated user's repos |
| POST | `/repos` | Create a repo |
| POST | `/repos/fork` | Fork a repo |
| GET | `/stats` | PR/issue/sync stats for a repo |
| GET | `/prs` | List PRs |
| POST | `/prs` | Create a PR |
| POST | `/prs/:number/merge` | Merge a PR |
| GET | `/prs/tracked` | Cached PR tracker rows |
| POST | `/prs/track` | Refresh the PR tracker for a repo |
| GET | `/issues` | List issues |
| POST | `/issues` | Create an issue |
| POST | `/issues/sync` | Sync one issue → task (+dispatch) |
| POST | `/sprints/:sprintId/pr` | Create a PR from a sprint (+summary comment) |
| POST | `/workflows/dispatch` | Trigger a workflow |
| POST | `/releases` | Create a release (notes from sprint if `sprintId`) |
| POST | `/webhook` | GitHub webhook (HMAC-verified) |

---

## 9. Database schema (master `data/app.db`)

```sql
github_repos(id, owner, name, token_encrypted, default_branch,
             permissions, created_at, updated_at, UNIQUE(owner, name));

github_pr_tracker(id, repo_id, owner, repo, number, title, state, head, base,
                  html_url, checks, review_state, created_at, updated_at,
                  UNIQUE(owner, repo, number));

github_sync_log(id, owner, repo, kind, detail, created_at);

-- tasks gain:
--   github_owner, github_repo, github_issue_number, github_url, github_pr_number
```

Migrations run automatically in `StorageService._migrate()` on boot and are
idempotent (`CREATE TABLE IF NOT EXISTS`, guarded `ALTER TABLE`).

---

## 10. Setup

```bash
# 1. Install the GitHub CLI and authenticate once on the master
gh auth login

# 2. (optional) set a global token/owner in .env, or add repos from the
#    dashboard's GitHub tab (per-repo tokens, encrypted).

# 3. start Computera
npm start
```

Workers require no GitHub configuration — they reach `gh` through the master via
the fleet proxy.

---

## 11. Notes / follow-ups

* The periodic sync (`startSync`) starts at boot when the integration is
  configured. If you add the first repo after boot, restart the master (or set a
  global token) to begin the poll loop; webhook-driven sync works immediately.
* `gh repo sync` for forks is exposed through the `gh` runner / scheduled sprint
  rather than a dedicated REST endpoint.
* Release notes are generated from the sprint feed when `sprintId` is supplied to
  `POST /api/github/releases`.