import express from 'express';
import { createProxyHandler } from '../proxy.js';
import { config } from '../config/env.js';

export function createProxyRoutes() {
  const router = express.Router();

  // Kilo proxy - mounted before body parser
  if (config.KILO_URL) {
    router.all('/kilo/*', createProxyHandler({
      targetUrl: config.KILO_URL,
      mountPath: '/proxy/kilo',
      timeoutMs: 10 * 60 * 1000,
    }));
  }

  // Ollama proxy - mounted before body parser
  if (config.OLLAMA_URL) {
    router.all('/ollama/*', createProxyHandler({
      targetUrl: config.OLLAMA_URL,
      mountPath: '/proxy/ollama',
      timeoutMs: 10 * 60 * 1000,
    }));
  }

  return router;
}