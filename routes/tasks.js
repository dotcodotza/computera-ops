import express from 'express';
import { listTasks, getTask, createTask, updateTask, deleteTask, TaskError } from '../tasks-db.js';

export function createTasksRoutes() {
  const router = express.Router();

  router.get('/', (req, res) => {
    try {
      res.json(listTasks(req.query));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/:id', (req, res) => {
    try {
      const task = getTask(req.params.id);
      if (!task) return res.status(404).json({ error: 'task not found' });
      res.json(task);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/', (req, res) => {
    try {
      res.status(201).json(createTask(req.body || {}));
    } catch (err) {
      if (err instanceof TaskError) return res.status(err.status).json({ error: err.message });
      res.status(500).json({ error: err.message });
    }
  });

  router.patch('/:id', (req, res) => {
    try {
      res.json(updateTask(req.params.id, req.body || {}));
    } catch (err) {
      if (err instanceof TaskError) return res.status(err.status).json({ error: err.message });
      res.status(500).json({ error: err.message });
    }
  });

  router.delete('/:id', (req, res) => {
    try {
      deleteTask(req.params.id);
      res.json({ success: true });
    } catch (err) {
      if (err instanceof TaskError) return res.status(err.status).json({ error: err.message });
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}