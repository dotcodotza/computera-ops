// Storage service: owns the single SQLite connection and exposes it to the
// route/service layer. All writers go through this one connection so there is
// exactly one writer to data/app.db (the master is the only writer).
import { openSqlite } from '../tasks-db.js';
import { paths } from '../config/paths.js';

export class StorageService {
  constructor() {
    this._db = openSqlite(paths.db);
    this._migrate();
  }

  getDb() {
    return this._db;
  }

  // GitHub integration schema. Tokens are stored encrypted (AES-GCM) with a key
  // derived from FLEET_TOKEN, so a leaked database never exposes a PAT.
  _migrate() {
    const db = this._db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS github_repos (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        name TEXT NOT NULL,
        token_encrypted TEXT NOT NULL DEFAULT '',
        default_branch TEXT NOT NULL DEFAULT 'main',
        permissions TEXT NOT NULL DEFAULT 'issues,prs',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(owner, name)
      );
      CREATE INDEX IF NOT EXISTS idx_github_repos_owner ON github_repos(owner);

      CREATE TABLE IF NOT EXISTS github_pr_tracker (
        id TEXT PRIMARY KEY,
        repo_id TEXT,
        owner TEXT NOT NULL,
        repo TEXT NOT NULL,
        number INTEGER NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        state TEXT NOT NULL DEFAULT 'open',
        head TEXT NOT NULL DEFAULT '',
        base TEXT NOT NULL DEFAULT '',
        html_url TEXT NOT NULL DEFAULT '',
        checks TEXT NOT NULL DEFAULT '{}',
        review_state TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(owner, repo, number)
      );
      CREATE INDEX IF NOT EXISTS idx_github_pr_state ON github_pr_tracker(state);

      CREATE TABLE IF NOT EXISTS github_sync_log (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        repo TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT '',
        detail TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_github_sync_created ON github_sync_log(created_at);
    `);

    // Tasks gain GitHub linkage columns so an issue can be traced to its task
    // and a sprint result can be posted back as a PR comment.
    const taskCols = new Set(db.prepare('PRAGMA table_info(tasks)').all().map(c => c.name));
    for (const [name, ddl] of [
      ['github_owner', 'ALTER TABLE tasks ADD COLUMN github_owner TEXT'],
      ['github_repo', 'ALTER TABLE tasks ADD COLUMN github_repo TEXT'],
      ['github_issue_number', 'ALTER TABLE tasks ADD COLUMN github_issue_number INTEGER'],
      ['github_url', 'ALTER TABLE tasks ADD COLUMN github_url TEXT'],
      ['github_pr_number', 'ALTER TABLE tasks ADD COLUMN github_pr_number INTEGER'],
    ]) {
      if (!taskCols.has(name)) db.exec(ddl);
    }
  }
}