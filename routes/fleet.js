import express from 'express';
import { requireFleetTokenStrict, requireFleetRead } from '../middleware/auth.js';
import { fleetRateLimit } from '../middleware/rateLimit.js';

export function createFleetRoutes(fleet) {
  const router = express.Router();

  router.post('/join', fleetRateLimit, requireFleetTokenStrict, (req, res) => {
    try {
      res.status(201).json({ ok: true, worker: fleet.join(req.body || {}) });
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.post('/heartbeat', fleetRateLimit, requireFleetTokenStrict, (req, res) => {
    try {
      res.json(fleet.heartbeat(req.body || {}));
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.get('/workers', fleetRateLimit, requireFleetRead, (req, res) => {
    res.json({
      role: 'master',
      self: { id: 'master', name: 'masternode', base_url: '', capabilities: fleet.getCapabilities() },
      workers: fleet.roster(),
      today: fleet.today(),
    });
  });

  router.get('/events', fleetRateLimit, requireFleetRead, (req, res) => {
    res.json({ events: fleet.events(req.query.limit) });
  });

  router.get('/today', fleetRateLimit, requireFleetRead, (req, res) => {
    res.json({ today: fleet.today(), role: 'master' });
  });

  router.post('/rotate', fleetRateLimit, requireFleetRead, (req, res) => {
    try {
      res.json({ today: fleet.today(), rotated: fleet.rotateNow() });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.delete('/workers/:id', fleetRateLimit, requireFleetTokenStrict, (req, res) => {
    try {
      const removed = fleet.removeWorker(req.params.id);
      if (!removed) return res.status(404).json({ error: 'worker not found' });
      res.json({ success: true, id: req.params.id });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/dispatch/:taskId', fleetRateLimit, requireFleetRead, async (req, res) => {
    try {
      const outcome = await fleet.dispatch(req.params.taskId);
      res.status(outcome.ok ? 200 : 409).json(outcome);
    } catch (err) {
      if (err instanceof Error && 'status' in err) return res.status(err.status).json({ error: err.message });
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/run/:taskId', fleetRateLimit, requireFleetTokenStrict, async (req, res) => {
    try {
      const task = req.body.task;
      if (!task) return res.status(400).json({ error: 'task required in body' });
      // This would need a runner registry - simplified for now
      res.json({ ok: false, error: 'not implemented in modular version yet' });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}