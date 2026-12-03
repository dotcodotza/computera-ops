// Engines service: manages the local Kilo and Ollama engines this node offers
// to the fleet. ensureKilo() starts `kilo serve` if it is not already up.
import { spawn } from 'child_process';
import { config } from '../config/env.js';
import { paths } from '../config/paths.js';

export class EnginesService {
  constructor() {
    this._kiloStarted = false;
  }

  async ensureKilo() {
    try {
      const r = await fetch(`${config.KILO_URL}/global/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return;
    } catch { /* not up */ }

    try {
      const exe = paths.kiloExe || 'kilo';
      spawn(exe, ['serve', '--port', '7777', '--hostname', '127.0.0.1'], {
        detached: true,
        stdio: 'ignore',
        shell: true,
      }).unref();
      this._kiloStarted = true;
      console.log('Kilo: started kilo serve');
    } catch (err) {
      console.warn('Kilo: could not start kilo serve:', err.message);
    }
  }

  async probe() {
    const out = { kilo: false, ollama: false, models: [] };
    try {
      const r = await fetch(`${config.KILO_URL}/global/health`, { signal: AbortSignal.timeout(3000) });
      out.kilo = r.ok;
      if (r.ok) {
        const data = await r.json().catch(() => ({}));
        if (data && data.healthy === false) out.kilo = false;
      }
    } catch { out.kilo = false; }
    try {
      const r = await fetch(`${config.OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(3000) });
      if (r.ok) {
        const data = await r.json().catch(() => ({}));
        out.ollama = true;
        out.models = (data.models || []).map(m => m.name).filter(Boolean).slice(0, 20);
      }
    } catch { out.ollama = false; }
    return out;
  }
}