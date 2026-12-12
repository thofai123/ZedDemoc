// Small in-memory rate limiter (no extra dependency). Fine for a single Railway instance;
// switch to a shared store (e.g. Redis) if the app is ever scaled to several instances.
function rateLimit({ windowMs, max, keyFrom = () => '', message }) {
  const hits = new Map(); // key -> { count, resetAt }

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
  }, Math.max(windowMs, 60_000));
  sweep.unref();

  return function limiter(req, res, next) {
    const now = Date.now();
    const key = `${req.ip}|${String(keyFrom(req) || '').trim().toLowerCase().slice(0, 120)}`;
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({
        error: message || `Too many attempts. Please try again in ${Math.ceil(retryAfter / 60)} minute(s).`,
      });
    }
    next();
  };
}

const MINUTE = 60_000;

// Keys include the account being targeted, so one attacker cannot lock out other users,
// and a whole classroom sharing one campus Wi-Fi IP is not blocked together.
const loginLimiter = rateLimit({ windowMs: 15 * MINUTE, max: 10, keyFrom: (req) => req.body?.email });
const accountActionLimiter = rateLimit({ windowMs: 15 * MINUTE, max: 10, keyFrom: (req) => req.body?.email });
const emailCodeLimiter = rateLimit({
  windowMs: 15 * MINUTE,
  max: 5,
  keyFrom: (req) => req.body?.email || req.body?.studentId || req.body?.identifier,
  message: 'Too many code requests. Please wait a few minutes before asking for another code.',
});
const studentAttemptLimiter = rateLimit({
  windowMs: 10 * MINUTE,
  max: 15,
  keyFrom: (req) => req.body?.studentId,
  message: 'Too many attempts for this Student ID. Please wait a few minutes and try again.',
});

// Location updates are keyed by the attendance record, so each student gets their own allowance.
const locationUpdateLimiter = rateLimit({
  windowMs: MINUTE,
  max: 30,
  keyFrom: (req) => (typeof req.body?.recordId === 'string' ? req.body.recordId : ''),
  message: 'Too many location updates. Please wait a moment.',
});

module.exports = { rateLimit, loginLimiter, accountActionLimiter, emailCodeLimiter, studentAttemptLimiter, locationUpdateLimiter };
