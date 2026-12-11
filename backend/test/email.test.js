const test = require('node:test');
const assert = require('node:assert/strict');

const ENV_KEYS = ['BREVO_API_KEY', 'BREVO_FROM', 'BREVO_FROM_NAME', 'RESEND_API_KEY', 'RESEND_FROM', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'];
function withEnv(values, fn) {
  const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  Object.assign(process.env, values);
  return Promise.resolve(fn()).finally(() => {
    for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  });
}
function mockFetch(handler) {
  const original = global.fetch;
  const calls = [];
  global.fetch = async (url, init) => { calls.push({ url, init }); return handler(url, init); };
  return { calls, restore: () => { global.fetch = original; } };
}
const email = require('../src/utils/otpEmail');

test('Brevo is preferred over SMTP and sent over HTTPS with the API key', () => withEnv({
  BREVO_API_KEY: 'xkeysib-test', BREVO_FROM: 'me@gmail.com', SMTP_HOST: 'smtp.gmail.com', SMTP_USER: 'u', SMTP_PASS: 'p',
}, async () => {
  assert.equal(email.isEmailDeliveryConfigured(), true);
  assert.equal(email.emailProviderName(), 'brevo');
  const m = mockFetch(() => new Response('{"messageId":"1"}', { status: 201 }));
  try {
    await email.sendOtpEmail('student@yahoo.com', '123456', 'STUDENT_REGISTER');
  } finally { m.restore(); }
  assert.equal(m.calls.length, 1);
  assert.equal(m.calls[0].url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(m.calls[0].init.headers['api-key'], 'xkeysib-test');
  const body = JSON.parse(m.calls[0].init.body);
  assert.deepEqual(body.sender, { email: 'me@gmail.com', name: 'ZEDCLASS' });
  assert.deepEqual(body.to, [{ email: 'student@yahoo.com' }]);
  assert.match(body.textContent, /123456/);
}));

test('a rejected Brevo request becomes a clear error instead of hanging', () => withEnv({ BREVO_API_KEY: 'bad', BREVO_FROM: 'me@gmail.com' }, async () => {
  const m = mockFetch(() => new Response('{"message":"Key not found"}', { status: 401 }));
  const originalError = console.error; console.error = () => {};
  try {
    await assert.rejects(email.sendEmail({ to: 'a@b.com', subject: 's', text: 't' }), { code: 'EMAIL_PROVIDER_REQUEST_FAILED', message: /HTTP 401/ });
  } finally { m.restore(); console.error = originalError; }
}));

test('network failures are reported clearly', () => withEnv({ BREVO_API_KEY: 'k', BREVO_FROM: 'me@gmail.com' }, async () => {
  const m = mockFetch(() => { throw new TypeError('fetch failed'); });
  try {
    await assert.rejects(email.sendEmail({ to: 'a@b.com', subject: 's', text: 't' }), { code: 'EMAIL_PROVIDER_REQUEST_FAILED', message: /could not be reached/ });
  } finally { m.restore(); }
}));

test('Brevo without a sender address is reported as not configured', () => withEnv({ BREVO_API_KEY: 'k' }, async () => {
  assert.equal(email.isEmailDeliveryConfigured(), false);
  await assert.rejects(email.sendEmail({ to: 'a@b.com', subject: 's', text: 't' }), { code: 'EMAIL_PROVIDER_NOT_CONFIGURED' });
}));

test('nothing configured', () => withEnv({}, () => {
  assert.equal(email.isEmailDeliveryConfigured(), false);
  assert.equal(email.emailProviderName(), null);
}));

test('a blocked SMTP port fails within the time limit instead of hanging', { timeout: 30000 }, () => withEnv({
  SMTP_HOST: '10.255.255.1', SMTP_USER: 'u', SMTP_PASS: 'p',  // non-routable: connection never answers
}, async () => {
  const started = Date.now();
  await assert.rejects(email.sendEmail({ to: 'a@b.com', subject: 's', text: 't' }));
  assert.ok(Date.now() - started < 20000, 'took ' + (Date.now() - started) + 'ms');
}));
