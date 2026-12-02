import { timingSafeEqual } from 'crypto';
import { config } from '../config/env.js';

const FLEET_TOKEN = config.FLEET_TOKEN;

function sameSecret(candidate, expected) {
  if (!candidate || !expected) return false;
  const a = Buffer.from(String(candidate));
  const b = Buffer.from(String(expected));
  return a.length === b.length && timingSafeEqual(a, b);
}

function isLoopbackHost(req) {
  const ip = String(req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  if (!ip) return false;
  if (ip === '::1' || ip === '127.0.0.1' || ip === 'localhost') return true;
  if (ip.startsWith('127.') || ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  const m = ip.match(/^172\.(\d+)\./);
  if (m) { const second = Number(m[1]); if (second >= 16 && second <= 31) return true; }
  return /^(fc|fd)/i.test(ip);
}

function hasFleetToken(req) {
  return !!FLEET_TOKEN && sameSecret(req.get('x-fleet-token'), FLEET_TOKEN);
}

export function requireFleetTokenStrict(req, res, next) {
  if (!FLEET_TOKEN) {
    if (isLoopbackHost(req)) return next();
    return res.status(401).json({ error: 'FLEET_TOKEN is required for remote fleet calls' });
  }
  if (hasFleetToken(req)) return next();
  return res.status(401).json({ error: 'Invalid fleet token' });
}

export function requireFleetRead(req, res, next) {
  if (!FLEET_TOKEN || hasFleetToken(req) || isLoopbackHost(req) || req.fleetLinkOk) return next();
  return res.status(401).json({ error: 'Fleet token required' });
}

const BASIC_AUTH_USER = config.BASIC_AUTH_USER;
const BASIC_AUTH_PASS = config.BASIC_AUTH_PASS;

export function basicAuth(req, res, next) {
  if (!BASIC_AUTH_USER || !BASIC_AUTH_PASS) return next();
  const header = req.headers.authorization || '';
  const [scheme, encoded] = header.split(' ');
  if (scheme !== 'Basic' || !encoded) {
    res.set('WWW-Authenticate', 'Basic realm="Computera Ops"');
    return res.status(401).json({ error: 'Basic auth required' });
  }
  const decoded = Buffer.from(encoded, 'base64').toString();
  const [user, pass] = decoded.split(':');
  if (user === BASIC_AUTH_USER && pass === BASIC_AUTH_PASS) return next();
  res.set('WWW-Authenticate', 'Basic realm="Computera Ops"');
  return res.status(401).json({ error: 'Invalid credentials' });
}