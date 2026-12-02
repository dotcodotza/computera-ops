const fleetHits = new Map();
const FLEET_WINDOW_MS = 60_000;
const FLEET_MAX = 240;

export function fleetRateLimit(req, res, next) {
  const key = req.ip || req.socket?.remoteAddress || 'unknown';
  const now = Date.now();
  const bucket = fleetHits.get(key) || { count: 0, windowStart: now };
  if (now - bucket.windowStart > FLEET_WINDOW_MS) {
    bucket.count = 0;
    bucket.windowStart = now;
  }
  bucket.count++;
  fleetHits.set(key, bucket);
  if (bucket.count > FLEET_MAX) {
    return res.status(429).json({ error: 'Too many fleet requests' });
  }
  next();
}