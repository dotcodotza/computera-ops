import express from 'express';
import { createServer } from 'http';
import { config } from './config/env.js';
import { paths } from './config/paths.js';
import { corsMiddleware } from './middleware/cors.js';
import { StorageService } from './services/storage.js';
import { FleetService } from './services/fleet.js';
import { SprintsService } from './services/sprints.js';
import { EnginesService } from './services/engines.js';
import { GitHubService } from './services/github.js';
import { createFleetRoutes } from './routes/fleet.js';
import { createTasksRoutes } from './routes/tasks.js';
import { createSprintsRoutes } from './routes/sprints.js';
import { createProxyRoutes } from './routes/proxy.js';
import { createFsRoutes } from './routes/fs.js';
import { createGithubRoutes } from './routes/github.js';
import { createChatRoutes } from './routes/chat.js';
import { createHealthRoutes } from './routes/health.js';
import * as store from './tasks-db.js';

const app = express();
const server = createServer(app);
const PORT = config.PORT;

// Middleware (order matters: proxy routes before body parser)
app.use(corsMiddleware);
app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ extended: true, limit: '100mb' }));

// Raw body for webhooks
app.use('/api/github/webhook', express.raw({ type: 'application/json' }));

// Initialize services
  const storage = new StorageService();
  // Expose the shared DB connection so services that lazy-import tasks-db can
  // reach the same single writer (the master is the only writer to app.db).
  globalThis.__computeraDb = storage.getDb();
  const fleet = new FleetService(store);
  const engines = new EnginesService();
  const sprints = new SprintsService(store, fleet.getFleet());
  const github = new GitHubService(fleet.getFleet());
  globalThis.__computeraGithub = github;

// Wire github service with store access
github.storeGetTaskByGitHub = (owner, repo, issueNumber) => {
  return store.getTaskByGitHub(owner, repo, issueNumber);
};

// Routes - proxy first (before body parser for streaming)
app.use('/proxy', createProxyRoutes());

// API routes
app.use('/api/fleet', createFleetRoutes(fleet.getFleet()));
app.use('/api/tasks', createTasksRoutes());
app.use('/api/sprints', createSprintsRoutes(sprints.getSprints()));
app.use('/api/fs', createFsRoutes());
app.use('/api/github', createGithubRoutes(github));
app.use('/api', createChatRoutes());
app.use('/api', createHealthRoutes({ fleet, storage, engines, github }));

// Static files (extensionless URLs like /dashboard resolve to .html)
app.use(express.static(paths.root + '/public', { extensions: ['html'] }));
app.get('/', (req, res) => res.redirect('/dashboard'));

// 404
app.use((req, res) => res.status(404).json({ error: 'Not found' }));

// Boot sequence
async function boot() {
  // Register self in fleet
  fleet.registerSelf();
  try { fleet.getFleet().today(); } catch (e) {}

  // Probe capabilities
  const caps = await fleet.probeCapabilities();
  fleet.getFleet().setCapabilities(caps);

  // Ensure Kilo
  await engines.ensureKilo();

  // Start fleet heartbeat (worker mode)
  if (config.MASTER_URL) {
    fleet.startHeartbeat(
      (today) => { /* onToday - could update activeLinkToken */ },
      (err) => console.warn('Fleet heartbeat failed:', err.message)
    );
  }

  // Start GitHub sync (master mode)
  if (config.ROLE === 'master' && github.isConfigured()) {
    github.startSync();
  }

  // Capability probe timer
  setInterval(async () => {
    const caps = await fleet.probeCapabilities();
    fleet.getFleet().setCapabilities(caps);
  }, 60000).unref();

  // Sprint tick timer (master only)
  if (config.ROLE === 'master') {
    setInterval(() => {
      sprints.getSprints().tick().catch(err => console.warn('Sprint tick failed:', err.message));
    }, 5000).unref();

    // Rotation check
    setInterval(() => {
      try { fleet.getFleet().expireStale(); } catch (err) { console.warn('Rotation check failed:', err.message); }
    }, 30000).unref();
  }

  console.log(`Computera Ops ${config.ROLE} starting on port ${PORT}`);
  console.log(`Fleet ID: ${fleet.getSelfInfo().id}`);
  console.log(`Capabilities: ${caps.kilo ? 'kilo' : ''} ${caps.ollama ? 'ollama' : ''}`);
}

boot().catch(err => {
  console.error('Boot failed:', err);
  process.exit(1);
});

server.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});

export { app, server };