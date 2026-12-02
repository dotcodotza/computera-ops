import express from 'express';
import { config } from '../config/env.js';

export function createHealthRoutes(services) {
  const router = express.Router();

  // Health check
  router.get('/health', async (req, res) => {
    const { fleet, engines, github } = services;
    const enginesHealth = { kilo: false, ollama: false, models: [] };

    try {
      const resKilo = await fetch(`${config.KILO_URL}/global/health`, { signal: AbortSignal.timeout(3000) });
      enginesHealth.kilo = resKilo.ok;
    } catch {}

    try {
      const resOllama = await fetch(`${config.OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(3000) });
      if (resOllama.ok) {
        const data = await resOllama.json().catch(() => ({}));
        enginesHealth.ollama = true;
        enginesHealth.models = (data.models || []).map(m => m.name).filter(Boolean).slice(0, 20);
      }
    } catch {}

    res.json({
      status: 'ok',
      role: config.ROLE,
      engines: enginesHealth,
      fleet: fleet ? { workers: fleet.getFleet().roster().length } : null,
      github: github ? { configured: github.isConfigured() } : null,
      timestamp: new Date().toISOString(),
    });
  });

  // Metrics
  router.get('/metrics', (req, res) => {
    const { fleet, storage } = services;
    const db = storage.getDb();
    const dbSize = db.prepare('SELECT page_count * page_size as size FROM pragma_page_count, pragma_page_size').get();
    const workerCount = fleet ? fleet.getFleet().roster().length : 0;
    const taskCount = db.prepare('SELECT COUNT(*) as count FROM tasks').get();

    res.json({
      startedAt: Date.now(),
      db: { size: dbSize?.size || 0, path: config.paths?.db || 'data/app.db' },
      fleet: { workers: workerCount },
      tasks: { total: taskCount?.count || 0 },
      uptime: process.uptime(),
      memory: process.memoryUsage(),
    });
  });

  // State
  router.get('/state', (req, res) => {
    const { fleet } = services;
    res.json({
      role: config.ROLE,
      self: fleet ? fleet.getSelfInfo() : null,
      today: fleet ? fleet.getFleet().today() : null,
      counts: { tasks: 0, workers: fleet ? fleet.getFleet().roster().length : 0 },
    });
  });

  return router;
}