import path from 'path';
import { fileURLToPath } from 'url';
import os from 'os';
import { config } from './env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

function resolveBin(name, envKey) {
  if (config[envKey]) return config[envKey];
  const candidates = [
    path.join(PROJECT_ROOT, 'tools', `${name}.exe`),
    path.join(process.env.USERPROFILE || os.homedir(), 'tools', `${name}.exe`),
    path.join('C:', 'tools', `${name}.exe`),
    name,
  ];
  for (const c of candidates) {
    try {
      return c;
    } catch {}
  }
  return name;
}

export const paths = {
  root: PROJECT_ROOT,
  data: path.join(PROJECT_ROOT, 'data'),
  memory: path.join(PROJECT_ROOT, 'memory'),
  uploads: path.join(PROJECT_ROOT, 'uploads'),
  povCache: path.join(PROJECT_ROOT, 'data', 'pdfcraft-cache'),
  db: path.join(PROJECT_ROOT, 'data', 'app.db'),
  cloudflared: resolveBin('cloudflared', 'CLOUDFLARED_BIN'),
  kiloExe: config.KILO_EXE || 'kilo',
  allowedFsRoots: [
    PROJECT_ROOT,
    process.env.USERPROFILE || os.homedir(),
    path.resolve(PROJECT_ROOT, '..'),
    ...config.ALLOWED_FS_ROOTS,
  ].filter(Boolean).map(r => path.resolve(r).toLowerCase()),
  sharedFsRoot: path.resolve(config.SHARED_FS_ROOT || PROJECT_ROOT).toLowerCase(),
  sharedFsDeny: new Set(['data', 'node_modules', 'memory', '.git', '.freebuff', '.tools', '.env', '.env.local']),
};