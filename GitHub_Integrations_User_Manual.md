# GitHub Integrations — User Manual

A practical, step-by-step guide to using Computera's GitHub features from the
dashboard. You do **not** need to edit code or run commands for day-to-day use —
everything is done from the **GitHub** tab.

> **Conventions used below**
> - **Bold** = a button you click.
> - `code` = a text box you type into.
> - *Required* means the action fails without it.
> - A green/“toast” message at the bottom confirms success; a red one explains
>   the error.

---

## Contents

1. [What you can do](#1-what-you-can-do)
2. [Before you start (prerequisites)](#2-before-you-start-prerequisites)
3. [Opening the GitHub tab](#3-opening-the-github-tab)
4. [Manage Repos — add/remove repositories](#4-manage-repos--addremove-repositories)
5. [Create Issue](#5-create-issue)
6. [PR Tracker](#6-pr-tracker)
7. [Stats](#7-stats)
8. [Sprint → PR](#8-sprint--pr)
9. [Workflow Dispatch](#9-workflow-dispatch)
10. [Release](#10-release)
11. [Automatic issue → task sync](#11-automatic-issue--task-sync)
12. [How the sprint PR/merge stages work](#12-how-the-sprint-prmerge-stages-work)
13. [Security & tokens](#13-security--tokens)
14. [Troubleshooting](#14-troubleshooting)
15. [Quick reference](#15-quick-reference)

---

## 1. What you can do

The GitHub tab lets you:

- **Track pull requests** across your repositories (open, draft, checks, review state).
- **See stats** — open PRs, PRs merged in the last 30 days, open issues, synced issues.
- **Create issues** without leaving the dashboard.
- **Manage repositories** — add or remove repos, each with its own encrypted token.
- **Create a PR from a sprint** in one click and post the sprint result as a comment.
- **Trigger CI/CD workflows** and **create releases** with notes generated from a sprint.
- **Sync GitHub issues into Computera tasks** automatically (and post results back as PR comments).

---

## 2. Before you start (prerequisites)

1. **Computera master must be running** and you can reach the dashboard at
   `http://localhost:3000/dashboard`.
2. **The GitHub CLI (`gh`) must be installed and authenticated on the master
   machine.** On the master, run once:

   ```bash
   gh auth login
   ```

   If `gh` is missing, the repository manager still works, but every action that
   talks to GitHub (PRs, issues, releases, workflows) will fail.
3. **A GitHub Personal Access Token (PAT)** per repository, with at least:
   `repo`, `workflow`, and (for webhooks) `admin:repo_hook`.

---

## 3. Opening the GitHub tab

1. Open `http://localhost:3000/dashboard`.
2. In the left rail, click the **GitHub** button (🐙).

The tab contains these cards, described in detail below:
**Manage Repos**, **Create Issue**, **PR Tracker**, **Stats**, **Sprint → PR**,
**Workflow Dispatch**, **Release**.

---

## 4. Manage Repos — add/remove repositories

Add a repository **once** before using most features. Tokens are encrypted and
never shown again.

### Text boxes

| Text box | Meaning | Notes |
| --- | --- | --- |
| `Owner` | GitHub user or organization that owns the repo, e.g. `acme`. | *Required.* |
| `Name` | Repository name, e.g. `frontend`. | *Required.* |
| `Token` | A GitHub Personal Access Token (`ghp_…`) for this repo. | Masked (password field). Encrypted at rest, then cleared from the box after saving. |
| `Default branch` | The repo's main branch name. | Pre-filled `main`; change to `develop`, etc. |
| `Permissions` | A free-text label describing what this repo is used for. | Pre-filled `issues,prs`. Informational only. |

### Buttons

| Button | What it does |
| --- | --- |
| **Add Repo** | Saves the repo + encrypted token. On success: toast “Repo added”, the **Token** box is cleared, and the repo list refreshes. Adding the **first** repo enables the GitHub integration. |
| **Remove** (next to each repo in the list) | Deletes that repo and its stored token. On success: toast “Repo removed” and the list refreshes. |

### The repo list

Each row shows `owner/name` and, below it, `default_branch · permissions`.

> If Stats/PRs still say “not configured” right after adding your first repo,
> restart the master once — the background sync loop starts at boot.

---

## 5. Create Issue

Open a GitHub issue directly from the dashboard.

### Text boxes

| Text box | Meaning | Notes |
| --- | --- | --- |
| `Owner` | Owner/org of the target repo. | *Required.* |
| `Repo` | Repository name. | *Required.* |
| `Title` | The issue title. | *Required.* Cleared after success. |
| `Description` | Issue body text. | Optional. Cleared after success. |
| `Labels` | Comma-separated labels, e.g. `bug, priority:high`. | Optional. Split on commas and trimmed. Use `computera:ready` to auto-sync the issue into a task; `priority:high` makes a high-priority task. |
| `Assignees` | Comma-separated GitHub usernames to assign. | Optional. |

### Buttons

| Button | What it does |
| --- | --- |
| **Create Issue** | Creates the issue on GitHub. On success: toast “Issue created” and the **Title**/**Description** boxes are cleared. On failure (e.g. missing title): a red toast shows the reason. |

---

## 6. PR Tracker

Shows open pull requests for your configured repositories.

### What each row shows

- `#number title` — the PR title, **clickable** (opens the PR on GitHub in a new tab).
- `head → base` — source branch → target branch.
- A **state** badge (`open`, etc.).
- `review: <state>` — latest review state when available (e.g. approved, changes requested).

PRs are grouped by `owner/repo` with a count pill per group.

### Buttons

| Button | What it does |
| --- | --- |
| **Refresh** | Reloads tracked PRs, stats, and the repo list from GitHub, then shows toast “GitHub refreshed”. |

> If empty: “No tracked PRs — Add a repo and refresh to track pull requests.”

---

## 7. Stats

Four number tiles for the **first configured repository** (`owner/name` at the
top of your repo list):

| Tile | Meaning |
| --- | --- |
| **Open PRs** | Pull requests currently open. |
| **Merged (30d)** | PRs merged in the last 30 days. |
| **Open Issues** | Issues currently open. |
| **Synced** | Issues already turned into Computera tasks (label `computera:synced`). |

> Stats have no inputs/buttons of their own — use **Refresh** in the PR Tracker
> to update them. They reflect the **first** repo in your list.

---

## 8. Sprint → PR

Turn a completed sprint into a pull request and post the sprint summary as a
comment on it.

### Text boxes

| Text box | Meaning | Notes |
| --- | --- | --- |
| `Sprint ID` | UUID of the sprint to publish. | *Required.* Used in the URL and as the default title. |
| `Owner` | Target repo owner/org. | *Required.* |
| `Repo` | Target repo name. | *Required.* |
| `Head branch` | Branch containing the sprint's changes. | *Required.* e.g. `feature/sprint-xyz`. |
| `Base branch` | Branch to merge into. | *Required.* Pre-filled `main`. |
| `Title` | PR title. | Optional; defaults to `Sprint <first-8-chars-of-id>`. |

### Buttons

| Button | What it does |
| --- | --- |
| **Create PR from Sprint** | Opens the PR and adds a comment listing the sprint goal and each completed stage. On success: toast “PR created from sprint”. |

---

## 9. Workflow Dispatch

Trigger a GitHub Actions workflow (CI/CD).

### Text boxes

| Text box | Meaning | Notes |
| --- | --- | --- |
| `Owner` | Repo owner/org. | *Required.* |
| `Repo` | Repository name. | *Required.* |
| `Workflow` | Workflow file name (e.g. `ci.yml`) or workflow name. | *Required.* |
| `Ref` | Branch or tag to run against. | Optional. |

### Buttons

| Button | What it does |
| --- | --- |
| **Run Workflow** | Dispatches the workflow. On success: toast “Workflow dispatched”. |

---

## 10. Release

Create a release, optionally with notes generated from a sprint.

### Text boxes

| Text box | Meaning | Notes |
| --- | --- | --- |
| `Owner` | Repo owner/org. | *Required.* |
| `Repo` | Repository name. | *Required.* |
| `Tag` | Release tag, e.g. `v1.2.3`. | *Required.* |
| `Sprint ID (for notes)` | If set, release notes are generated from the sprint goal + completed stages. | Optional. |

### Buttons

| Button | What it does |
| --- | --- |
| **Create Release** | Publishes the release. On success: toast “Release created”. |

---

## 11. Automatic issue → task sync

Computera can turn GitHub issues into fleet tasks with no manual step.

**How it happens**

- Issues labelled **`computera:ready`** are picked up by the background sync
  (every 5 minutes by default) and turned into tasks.
- Each task is linked back to the issue (owner, repo, issue number, URL) and
  dispatched to the fleet.
- The issue is then labelled **`computera:synced`** so it isn't duplicated.
- When the task's sprint finishes, the result can be posted back as a **PR
  comment**, and **human PR comments** are fed back into the running sprint so
  the AI adapts to review feedback.

**Tips**

- Add `computera:ready` to queue an issue; add `priority:high` for a high-priority task.
- For instant sync instead of the 5-minute poll, have your administrator
  configure a GitHub webhook (`GITHUB_WEBHOOK_SECRET`).

---

## 12. How the sprint PR/merge stages work

When a task involves code + a pull request, the sprint automatically runs:

| Stage | Role | What it does |
| --- | --- | --- |
| `research` | worker | Gathers context |
| `draft` | worker | Writes the change |
| `pr-review` | orchestrator | Reviews the diff (no merge) |
| `pr-create` | pace-maker | Opens the PR (`gh pr create --fill --base main`) |
| `pr-merge` | orchestrator | Merges after review (`gh pr merge --auto --squash`) and comments what it did |
| `polish` | worker | Final cleanup |

Watch each stage's progress in the sprint feed.

---

## 13. Security & tokens

- **Tokens stay on the master.** Per-repo tokens are AES-256-GCM encrypted with
  a key derived from the fleet secret; a leaked database alone can't decrypt them.
- **Workers never see tokens.** Worker `gh` requests go through the master (fleet proxy).
- **The dashboard never shows a token again** after you save it.
- Use **minimal scopes** per token (`repo`, `workflow`, `admin:repo_hook`).

---

## 14. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `GitHub not configured` (503) on Stats/PRs | No repo added and no global token | Add a repo in **Manage Repos**, then restart the master once |
| Actions fail with `gh spawn error` / `not on PATH` | `gh` not installed on master | Install GitHub CLI and run `gh auth login` |
| `gh exited` with auth error | Bad/expired token | Re-add the repo with a fresh PAT |
| Issue not becoming a task | Missing `computera:ready` label, or sync not started | Add the label; restart master if it was the first repo |
| A red toast on **Create Issue** | Missing *Required* field (e.g. Title) | Fill Owner, Repo, Title and retry |
| `/dashboard` shows `Not found` | Old build without extensionless static routes | Use `/dashboard.html`, or update to the current build |
| Webhook returns 401 | Wrong/missing webhook secret | Match `GITHUB_WEBHOOK_SECRET` with GitHub |

---

## 15. Quick reference

| Task | Card | Field(s) | Button |
| --- | --- | --- | --- |
| Add a repo | Manage Repos | Owner, Name, Token, Default branch, Permissions | **Add Repo** |
| Remove a repo | Manage Repos | — | **Remove** |
| New issue | Create Issue | Owner, Repo, Title, Description, Labels, Assignees | **Create Issue** |
| Refresh data | PR Tracker | — | **Refresh** |
| PR from sprint | Sprint → PR | Sprint ID, Owner, Repo, Head, Base, Title | **Create PR from Sprint** |
| Run CI/CD | Workflow Dispatch | Owner, Repo, Workflow, Ref | **Run Workflow** |
| Publish release | Release | Owner, Repo, Tag, Sprint ID | **Create Release** |
| Sync an issue now | — | label the issue `computera:ready` | — |

**Default sync interval:** every 5 minutes (`GITHUB_SYNC_INTERVAL_MS=300000`).
**Dashboard URL:** `http://localhost:3000/dashboard`.