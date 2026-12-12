const test = require('node:test');
const assert = require('node:assert');
const { isAllowedOrigin, contentSecurityPolicy, checkEnvironment, normalizeOrigin } = require('../src/middleware/security');

const prod = { NODE_ENV: 'production', RAILWAY_PUBLIC_DOMAIN: 'zeddemoc-backend-production.up.railway.app' };

test('CORS allows our site, the Android app and no-origin requests only', () => {
  assert.ok(isAllowedOrigin(undefined, prod));
  assert.ok(isAllowedOrigin('https://zeddemoc-backend-production.up.railway.app', prod));
  assert.ok(isAllowedOrigin('https://localhost', prod));
  assert.ok(isAllowedOrigin('capacitor://localhost', prod));
  assert.ok(!isAllowedOrigin('https://evil.example', prod));
  assert.ok(!isAllowedOrigin('http://localhost:5173', prod), 'dev server is not allowed in production');
  assert.ok(isAllowedOrigin('https://attendance.example.ac.zm', { ...prod, ALLOWED_ORIGINS: 'https://attendance.example.ac.zm/' }));
});

test('CSP blocks inline scripts and framing but allows Firebase', () => {
  const csp = contentSecurityPolicy(prod);
  assert.match(csp, /script-src 'self' https:\/\/www\.gstatic\.com(;|$)/);
  assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /connect-src[^;]*wss:\/\/zeddemoc-backend-production\.up\.railway\.app/);
});

test('startup check refuses to run without secrets and warns on weak ones', () => {
  const quiet = { warn() {} };
  assert.throws(() => checkEnvironment({ NODE_ENV: 'production' }, quiet), /DATABASE_URL.*JWT_SECRET/);
  const warnings = checkEnvironment({ NODE_ENV: 'production', DATABASE_URL: 'x', JWT_SECRET: 'short' }, quiet);
  assert.ok(warnings.some((w) => /32 characters/.test(w)));
  assert.deepStrictEqual(checkEnvironment({ NODE_ENV: 'production', DATABASE_URL: 'x', JWT_SECRET: 'x'.repeat(40) }, quiet), []);
});

test('origins are normalised and odd schemes rejected', () => {
  assert.strictEqual(normalizeOrigin('https://Example.com/path?q=1'), 'https://example.com');
  assert.strictEqual(normalizeOrigin('javascript:alert(1)'), null);
  assert.strictEqual(normalizeOrigin({}), null);
});
