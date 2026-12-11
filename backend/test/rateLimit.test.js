const test = require('node:test');
const assert = require('node:assert/strict');
const { rateLimit } = require('../src/middleware/rateLimit');

function call(limiter, { ip = '1.1.1.1', body = {} } = {}) {
  const res = {
    statusCode: 200, headers: {}, payload: null,
    set(k, v) { this.headers[k] = v; return this; },
    status(code) { this.statusCode = code; return this; },
    json(p) { this.payload = p; return this; },
  };
  let passed = false;
  limiter({ ip, body }, res, () => { passed = true; });
  return { passed, res };
}

test('blocks after the limit with 429 and Retry-After', () => {
  const limiter = rateLimit({ windowMs: 60_000, max: 3, keyFrom: (req) => req.body.email });
  for (let i = 0; i < 3; i += 1) assert.equal(call(limiter, { body: { email: 'a@x.com' } }).passed, true);
  const blocked = call(limiter, { body: { email: 'a@x.com' } });
  assert.equal(blocked.passed, false);
  assert.equal(blocked.res.statusCode, 429);
  assert.ok(Number(blocked.res.headers['Retry-After']) > 0);
});

test('one account being blocked does not affect another account or IP', () => {
  const limiter = rateLimit({ windowMs: 60_000, max: 1, keyFrom: (req) => req.body.email });
  call(limiter, { body: { email: 'a@x.com' } });
  assert.equal(call(limiter, { body: { email: 'a@x.com' } }).passed, false);
  assert.equal(call(limiter, { body: { email: 'b@x.com' } }).passed, true);
  assert.equal(call(limiter, { ip: '2.2.2.2', body: { email: 'a@x.com' } }).passed, true);
});

test('keys ignore case and surrounding spaces', () => {
  const limiter = rateLimit({ windowMs: 60_000, max: 1, keyFrom: (req) => req.body.email });
  call(limiter, { body: { email: 'A@X.com' } });
  assert.equal(call(limiter, { body: { email: '  a@x.COM ' } }).passed, false);
});

test('a class of 40 students on one Wi-Fi IP is not blocked', () => {
  const limiter = rateLimit({ windowMs: 60_000, max: 15, keyFrom: (req) => req.body.studentId });
  for (let i = 0; i < 40; i += 1) {
    assert.equal(call(limiter, { ip: '10.0.0.1', body: { studentId: `2021${i}` } }).passed, true);
  }
});
