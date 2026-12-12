// Security settings shared by the HTTP server and Socket.IO: allowed origins, headers,
// startup checks for environment variables, and safe error responses.

const DEFAULT_PUBLIC_ORIGIN = 'https://zeddemoc-backend-production.up.railway.app';

// Capacitor serves the Android app from these origins.
const NATIVE_APP_ORIGINS = ['https://localhost', 'capacitor://localhost', 'http://localhost'];
const DEV_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:5000', 'http://localhost:5055'];

function normalizeOrigin(value) {
  try {
    const url = new URL(String(value).trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:' && url.protocol !== 'capacitor:') return null;
    return url.origin === 'null' ? `${url.protocol}//${url.host}` : url.origin;
  } catch {
    return null;
  }
}

function allowedOrigins(env = process.env) {
  const list = new Set([DEFAULT_PUBLIC_ORIGIN, ...NATIVE_APP_ORIGINS]);
  if (env.RAILWAY_PUBLIC_DOMAIN) list.add(`https://${env.RAILWAY_PUBLIC_DOMAIN}`);
  for (const item of String(env.ALLOWED_ORIGINS || '').split(',')) {
    const origin = item.trim() && normalizeOrigin(item);
    if (origin) list.add(origin);
  }
  if (env.NODE_ENV !== 'production') DEV_ORIGINS.forEach((origin) => list.add(origin));
  return list;
}

function isAllowedOrigin(origin, env = process.env) {
  // Requests without an Origin header come from the same page, the native HTTP stack or tools like curl.
  if (!origin) return true;
  return allowedOrigins(env).has(origin);
}

function corsOptions(env = process.env) {
  return {
    origin(origin, callback) {
      callback(null, isAllowedOrigin(origin, env));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600,
  };
}

function contentSecurityPolicy(env = process.env) {
  const sockets = [...allowedOrigins(env)]
    .filter((origin) => origin.startsWith('https://') && !origin.includes('localhost'))
    .map((origin) => origin.replace('https://', 'wss://'));
  return [
    "default-src 'self'",
    "script-src 'self' https://www.gstatic.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    ["connect-src 'self'", ...sockets, 'https://*.googleapis.com', 'https://www.gstatic.com'].join(' '),
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

function securityHeaders(env = process.env) {
  const csp = contentSecurityPolicy(env);
  return function applySecurityHeaders(req, res, next) {
    res.set({
      'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-DNS-Prefetch-Control': 'off',
      'X-Permitted-Cross-Domain-Policies': 'none',
      // Attendance needs location and the QR scanner needs the camera; everything else stays off.
      'Permissions-Policy': 'geolocation=(self), camera=(self), microphone=(), payment=(), usb=(), interest-cohort=()',
    });
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    next();
  };
}

/** Checks required settings once at startup. Returns a list of problems; throws only for fatal ones. */
function checkEnvironment(env = process.env, log = console) {
  const fatal = [];
  const warnings = [];
  if (!env.DATABASE_URL) fatal.push('DATABASE_URL is not set.');
  if (!env.JWT_SECRET) fatal.push('JWT_SECRET is not set, so nobody could log in safely.');
  else if (env.JWT_SECRET.length < 32) warnings.push('JWT_SECRET is shorter than 32 characters. Replace it with a long random value.');
  if (env.NODE_ENV !== 'production') warnings.push('NODE_ENV is not "production"; error details may be more verbose.');
  warnings.forEach((message) => log.warn('[security] ' + message));
  if (fatal.length) throw new Error('[security] ' + fatal.join(' '));
  return warnings;
}

/** Last error handler: never send stack traces or internal messages to the browser. */
function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request body is not valid JSON.' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large.' });
  console.error('Unhandled request error:', req.method, req.path, err?.message);
  if (res.headersSent) return res.end();
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
}

module.exports = {
  DEFAULT_PUBLIC_ORIGIN,
  allowedOrigins,
  isAllowedOrigin,
  corsOptions,
  contentSecurityPolicy,
  securityHeaders,
  checkEnvironment,
  errorHandler,
  normalizeOrigin,
};
