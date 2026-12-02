import express from 'express';
import { createSprint, getSprint, listSprints, updateSprint, addSprintStep, listSprintSteps, getSprintStep, updateSprintStep, nextPendingStep, addSprintFeed, listSprintFeed, resetInterruptedSprints, listSprintStepsForTask } from '../sprints-db.js';

export function createSprintsRoutes(sprints) {
  const router = express.Router();

  router.get('/', (req, res) => {
    try {
      res.json({ sprints: listSprints(Number(req.query.limit) || 50) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/:id', (req, res) => {
    try {
      const sprint = getSprint(req.params.id);
      if (!sprint) return res.status(404).json({ error: 'sprint not found' });
      res.json(sprint);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/', (req, res) => {
    try {
      const sprint = sprints.create(req.body || {});
      res.status(201).json(sprint);
    } catch (err) {
      if (err instanceof Error && 'status' in err) return res.status(err.status).json({ error: err.message });
      res.status(500).json({ error: err.message });
    }
  });

  router.patch('/:id', (req, res) => {
    try {
      res.json(updateSprint(req.params.id, req.body || {}));
    } catch (err) {
      if (err instanceof Error && 'status' in err) return res.status(err.status).json({ error: err.message });
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/:id/start', (req, res) => {
    try {
      res.json(sprints.start(req.params.id));
    } catch (err) {
      if (err instanceof Error && 'status' in err) return res.status(err.status).json({ error: err.message });
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/:id/pause', (req, res) => {
    try {
      res.json(sprints.pause(req.params.id));
    } catch (err) {
      if (err instanceof Error && 'status' in err) return res.status(err.status).json({ error: err.message });
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/:id/resume', (req, res) => {
    try {
      res.json(sprints.resume(req.params.id));
    } catch (err) {
      if (err instanceof Error && 'status' in err) return res.status(err.status).json({ error: err.message });
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/:id/stop', (req, res) => {
    try {
      res.json(sprints.stop(req.params.id));
    } catch (err) {
      if (err instanceof Error && 'status' in err) return res.status(err.status).json({ error: err.message });
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/:id/steps', (req, res) => {
    try {
      res.json({ steps: listSprintSteps(req.params.id) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/:id/steps/:stepId', (req, res) => {
    try {
      const step = getSprintStep(req.params.stepId);
      if (!step) return res.status(404).json({ error: 'step not found' });
      res.json(step);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/:id/steps/:stepId/approve', (req, res) => {
    try {
      res.json(sprints.approve(req.params.id, req.params.stepId, req.body || {}));
    } catch (err) {
      if (err instanceof Error && 'status' in err) return res.status(err.status).json({ error: err.message });
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/:id/steps/:stepId/retry', (req, res) => {
    try {
      res.json(sprints.retry(req.params.id, req.params.stepId));
    } catch (err) {
      if (err instanceof Error && 'status' in err) return res.status(err.status).json({ error: err.message });
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/:id/steps/:stepId/skip', (req, res) => {
    try {
      res.json(sprints.skip(req.params.id, req.params.stepId));
    } catch (err) {
      if (err instanceof Error && 'status' in err) return res.status(err.status).json({ error: err.message });
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/:id/status', (req, res) => {
    try {
      res.json(sprints.status(req.params.id));
    } catch (err) {
      if (err instanceof Error && 'status' in err) return res.status(err.status).json({ error: err.message });
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/:id/feed', (req, res) => {
    try {
      res.json({ feed: listSprintFeed({ sprintId: req.params.id, limit: Number(req.query.limit) || 200 }) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}