const crypto = require('crypto');
const nodemailer = require('nodemailer');

function hashOtp(code) {
  const secret = process.env.JWT_SECRET || 'local-only-otp-pepper';
  return crypto.createHmac('sha256', secret).update(String(code || '').trim()).digest('hex');
}

function isValidEmailAddress(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

function isEmailDeliveryConfigured() {
  const resendConfigured = Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM);
  const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
  return resendConfigured || smtpConfigured;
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
  });
}

async function sendEmail({ to, subject, text }) {
  if (process.env.RESEND_API_KEY) {
    if (!process.env.RESEND_FROM) {
      const error = new Error('RESEND_FROM is required when Resend is configured.');
      error.code = 'EMAIL_PROVIDER_NOT_CONFIGURED';
      throw error;
    }

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.RESEND_FROM,
        to: [to],
        subject,
        text,
      }),
    });

    if (!response.ok) {
      const error = new Error('Resend email request failed (HTTP ' + response.status + ').');
      error.code = 'EMAIL_PROVIDER_REQUEST_FAILED';
      throw error;
    }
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
  sendOtpEmail,
};