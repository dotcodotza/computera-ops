import express from 'express';
import { config } from '../config/env.js';
import { assignFleetRoles, ROLES } from '../sprint.js';

export function createHealthRoutes(services) {
  const router = express.Router();

  // Roles: derive pace-maker / worker / orchestrator labels from the models
  // actually installed across the fleet (smallest model announces progress,
  // largest reviews/delegates, the rest do the work). The dashboard reads
  // `workers[].roles` to tag each node.
  router.get('/automations/roles', (req, res) => {
    const { fleet } = services;
    try {
      const roster = fleet ? fleet.getFleet().roster() : [];
      const overrides = {};
      const allModels = [];
      for (const w of roster) {
        const models = (w.capabilities && w.capabilities.models) || w.models || [];
        for (const m of models) if (m) allModels.push(String(m));
      }
      const assignments = assignFleetRoles(allModels, overrides);
      const roleByModel = {};
      for (const a of assignments) roleByModel[a.model] = a.role;

      const workers = roster.map(w => {
        const models = (w.capabilities && w.capabilities.models) || w.models || [];
        const roles = [...new Set(models.map(m => roleByModel[String(m)]).filter(Boolean))];
        return {
          id: w.id,
          name: w.name,
          status: w.status,
          is_self: !!w.is_self,
          models,
          roles,
          load: w.load || 0,
        };
      });

      res.json({
        roles: ROLES,
        parallel: config.MAX_CONCURRENCY || 1,
        models: [...new Set(allModels)],
        workers,
      });
    } catch (err) {
      res.status(500).json({ error: err.message, workers: [] });
    }
  });

  // Health check
  // Probe the local engines (Kilo + Ollama) once; shared by /health and /models.
  async function enginesHealth() {
    const out = { kilo: false, ollama: false, models: [] };
    try {
      const resKilo = await fetch(`${config.KILO_URL}/global/health`, { signal: AbortSignal.timeout(3000) });
      out.kilo = resKilo.ok;
    } catch {}
    try {
      const resOllama = await fetch(`${config.OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(3000) });
      if (resOllama.ok) {
        const data = await resOllama.json().catch(() => ({}));
        out.ollama = true;
        out.models = (data.models || []).map(m => m.name).filter(Boolean).slice(0, 20);
      }
    } catch {}
    return out;
  }

  // Model list (used by the chat/studio model dropdowns). Returns objects with
  // a `name` field for compatibility with the front-end (m.name).
  router.get('/models', async (req, res) => {
    const e = await enginesHealth();
    res.json({
      models: e.models.map(name => ({ name })),
      kilo: e.kilo,
      ollama: e.ollama,
    });
  });

  router.get('/health', async (req, res) => {
    const { fleet, github } = services;
    const eng = await enginesHealth();

    res.json({
      status: 'ok',
      role: config.ROLE,
      engines: eng,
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