// Fleet service: wraps the createFleet factory (fleet.js) and the worker-side
// heartbeat loop. Keeps the route layer free of fleet wiring details.
import os from 'os';
import { createFleet, probeCapabilities, startWorkerHeartbeat } from '../fleet.js';
import { config } from '../config/env.js';
import { paths } from '../config/paths.js';

export class FleetService {
  constructor(store) {
    this.store = store;
    this.selfId = config.ROLE === 'worker'
      ? String(config.WORKER_ID || `${os.hostname().toLowerCase().replace(/[^a-z0-9-]/g, '-')}-${config.PORT}`)
      : 'master';
    this.selfName = String(config.WORKER_NAME || (config.ROLE === 'worker' ? os.hostname() : 'masternode'));
    this.selfUrl = config.PUBLIC_URL || `http://localhost:${config.PORT}`;

    this._fleet = createFleet({
      store,
      token: config.FLEET_TOKEN,
      hostUrl: this.selfUrl,
      selfId: this.selfId,
      selfName: this.selfName,
      staleMs: 45000,
    });

    this._heartbeat = null;
  }

  getFleet() {
    return this._fleet;
  }

  getSelfInfo() {
    return {
      id: this.selfId,
      name: this.selfName,
      base_url: this.selfUrl,
      capabilities: this._fleet.getCapabilities(),
    };
  }

  async probeCapabilities() {
    return probeCapabilities({
      ollamaUrl: config.OLLAMA_URL,
      kiloUrl: config.KILO_URL,
    });
  }

  registerSelf() {
    return this._fleet.registerSelf();
  }

  // Worker-side: announce + heartbeat to the master on an interval.
  startHeartbeat(onToday, onError) {
    if (config.ROLE !== 'worker' || !config.MASTER_URL) return null;
    this._heartbeat = startWorkerHeartbeat({
      masterUrl: config.MASTER_URL,
      token: config.FLEET_TOKEN,
      intervalMs: 15000,
      info: () => ({
        id: this.selfId,
        name: this.selfName,
        base_url: this.selfUrl,
        capabilities: {
          ...this._fleet.getCapabilities(),
          public_url: config.PUBLIC_URL,
          relay_only: !config.PUBLIC_URL,
        },
        max_concurrency: config.MAX_CONCURRENCY,
      }),
      onToday,
      onError,
    });
    return this._heartbeat;
  }

  stopHeartbeat() {
    if (this._heartbeat) {
      this._heartbeat.stop();
      this._heartbeat = null;
    }
  }
}

export { paths };