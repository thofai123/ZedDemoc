const crypto = require('crypto');
const nodemailer = require('nodemailer');

function hashOtp(code) {
  const secret = process.env.JWT_SECRET || 'local-only-otp-pepper';
  return crypto.createHmac('sha256', secret).update(String(code || '').trim()).digest('hex');
}

function isValidEmailAddress(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

// Railway's Hobby plan blocks outbound SMTP (ports 25/465/587), so on Railway use an
// HTTPS email API: Brevo (free tier, can send from a verified Gmail address) or Resend.
// Provider order: Brevo, then Resend, then SMTP.
const EMAIL_TIMEOUT_MS = 15000;

function isEmailDeliveryConfigured() {
  const brevoConfigured = Boolean(process.env.BREVO_API_KEY && process.env.BREVO_FROM);
  const resendConfigured = Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM);
  const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
  return brevoConfigured || resendConfigured || smtpConfigured;
}

function emailProviderName() {
  if (process.env.BREVO_API_KEY) return 'brevo';
  if (process.env.RESEND_API_KEY) return 'resend';
  if (process.env.SMTP_HOST) return 'smtp';
  return null;
}

async function postJson(url, headers, body, providerLabel) {
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
    });
  } catch (cause) {
    const error = new Error(providerLabel + ' could not be reached: ' + (cause.name === 'TimeoutError' ? 'timed out' : cause.message));
    error.code = 'EMAIL_PROVIDER_REQUEST_FAILED';
    throw error;
  }
  if (!response.ok) {
    let detail = '';
    try { detail = (await response.text()).slice(0, 300); } catch { /* ignore */ }
    console.error(providerLabel + ' email request failed (HTTP ' + response.status + '): ' + detail);
    const error = new Error(providerLabel + ' email request failed (HTTP ' + response.status + ').');
    error.code = 'EMAIL_PROVIDER_REQUEST_FAILED';
    throw error;
  }
}

function getMailer() {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) {
    const error = new Error('No email delivery provider is configured.');
    error.code = 'EMAIL_PROVIDER_NOT_CONFIGURED';
    throw error;
  }

  const port = Number(process.env.SMTP_PORT || 465);
  const secure = process.env.SMTP_SECURE
    ? String(process.env.SMTP_SECURE).toLowerCase() === 'true'
    : port === 465;

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    // Fail fast instead of hanging when the host blocks SMTP (as Railway Hobby does).
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: EMAIL_TIMEOUT_MS,
  });
}

async function sendEmail({ to, subject, text }) {
  if (process.env.BREVO_API_KEY) {
    if (!process.env.BREVO_FROM) {
      const error = new Error('BREVO_FROM (a verified sender email) is required when Brevo is configured.');
      error.code = 'EMAIL_PROVIDER_NOT_CONFIGURED';
      throw error;
    }
    await postJson('https://api.brevo.com/v3/smtp/email', { 'api-key': process.env.BREVO_API_KEY }, {
      sender: { email: process.env.BREVO_FROM, name: process.env.BREVO_FROM_NAME || 'ZEDCLASS' },
      to: [{ email: to }],
      subject,
      textContent: text,
    }, 'Brevo');
    return;
  }

  if (process.env.RESEND_API_KEY) {
    if (!process.env.RESEND_FROM) {
      const error = new Error('RESEND_FROM is required when Resend is configured.');
      error.code = 'EMAIL_PROVIDER_NOT_CONFIGURED';
      throw error;
    }

    await postJson('https://api.resend.com/emails', { Authorization: 'Bearer ' + process.env.RESEND_API_KEY }, {
      from: process.env.RESEND_FROM,
      to: [to],
      subject,
      text,
    }, 'Resend');
    return;
  }

  const mailer = getMailer();
  const from = process.env.SMTP_FROM || '"ZEDCLASS" <' + process.env.SMTP_USER + '>';
  await mailer.sendMail({ from, to, subject, text });
}

async function sendOtpEmail(email, code, purpose) {
  const messages = {
    REGISTER: {
      subject: 'ZEDCLASS lecturer verification code',
      action: 'verify your lecturer account',
    },
    RESET_PASSWORD: {
      subject: 'ZEDCLASS password reset code',
      action: 'reset your lecturer password',
    },
    STUDENT_REGISTER: {
      subject: 'ZEDCLASS student account verification code',
      action: 'verify your student account',
    },
    STUDENT_PIN_RESET: {
      subject: 'ZEDCLASS student PIN reset code',
      action: 'reset your student check-in PIN',
    },
    STUDENT_RECOVERY_EMAIL: {
      subject: 'ZEDCLASS recovery email verification code',
      action: 'verify your recovery email',
    },
  };
  const message = messages[purpose];
  if (!message) throw new Error('Unsupported email code purpose.');

  await sendEmail({
    to: email,
    subject: message.subject,
    text: 'Your ZEDCLASS code to ' + message.action + ' is: ' + code + '\n\n' +
      'This code expires in 15 minutes and can only be used once. ' +
      'If you did not request it, you can ignore this email.',
  });
}

module.exports = {
  hashOtp,
  isValidEmailAddress,
  isEmailDeliveryConfigured,
  emailProviderName,
  sendEmail,
  sendOtpEmail,
};