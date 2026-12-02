import 'dotenv/config';

const required = [
  'FLEET_TOKEN',
  'MASTER_URL',
];

const optional = {
  NODE_ROLE: 'master',
  PORT: '3000',
  KILO_URL: 'http://127.0.0.1:7777',
  OLLAMA_URL: 'http://localhost:11434',
  PUBLIC_URL: '',
  PUBLIC_MODE: 'false',
  POV_MODE: 'proxy',
  WORKER_ID: '',
  WORKER_NAME: '',
  HOST_LINK_TOKEN: '',
  ALLOWED_FS_ROOTS: '',
  WORKSPACE_SHARE: 'read',
  SHARED_FS_ROOT: '',
  MAX_CONCURRENCY: '1',
  GITHUB_TOKEN: '',
  GITHUB_OWNER: '',
  GITHUB_REPOS: '',
  GITHUB_WEBHOOK_SECRET: '',
  GITHUB_SYNC_INTERVAL_MS: '300000',
  CLOUDFLARED_BIN: '',
  BASIC_AUTH_USER: '',
  BASIC_AUTH_PASS: '',
  EXA_API_KEY: '',
};

export const config = {};

for (const key of required) {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  config[key] = value;
}

for (const [key, defaultValue] of Object.entries(optional)) {
  config[key] = process.env[key] ?? defaultValue;
}

config.ROLE = config.NODE_ROLE.toLowerCase() === 'worker' ? 'worker' : 'master';
config.MASTER_URL = config.MASTER_URL.replace(/\/+$/, '');
config.PUBLIC_URL = config.PUBLIC_URL.replace(/\/+$/, '');
config.PUBLIC_MODE = ['1', 'true', 'yes', 'on'].includes(config.PUBLIC_MODE.toLowerCase());
config.POV_MODE = config.POV_MODE.toLowerCase() === 'embed' ? 'embed' : 'proxy';
config.WORKSPACE_SHARE = (() => {
  const v = config.WORKSPACE_SHARE.toLowerCase();
  if (['off', '0', 'no', 'false', 'none'].includes(v)) return 'off';
  if (['write', 'rw', 'read-write', 'edit'].includes(v)) return 'write';
  return 'read';
})();
config.ALLOWED_FS_ROOTS = config.ALLOWED_FS_ROOTS
  ? config.ALLOWED_FS_ROOTS.split(';').filter(Boolean)
  : [];
config.GITHUB_REPOS = config.GITHUB_REPOS
  ? config.GITHUB_REPOS.split(',').map(s => s.trim()).filter(Boolean)
  : [];
config.MAX_CONCURRENCY = Number(config.MAX_CONCURRENCY);
config.GITHUB_SYNC_INTERVAL_MS = Number(config.GITHUB_SYNC_INTERVAL_MS);

export default config;