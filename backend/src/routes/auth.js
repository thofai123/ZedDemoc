const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const prisma = require('../config/db');
const { getZambianCalendarYear } = require('../utils/helpers');

const router = express.Router();
const isAllowedLecturerEmail = (email) =>
  /^[^\s@]+@(gmail\.com|outlook\.com|yahoo\.com)$/i.test(String(email || '').trim());

function isStrongPassword(password) {
  const value = String(password || '');
  return value.length >= 8 && /\d/.test(value) && /[^A-Za-z0-9\s]/.test(value);
}

function hashOtp(code) {
  return crypto.createHmac('sha256', process.env.JWT_SECRET || 'local-only-otp-pepper').update(String(code || '').trim()).digest('hex');
}

function getMailer() {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) return null;

  const port = Number(process.env.SMTP_PORT || 465);
  const secureValue = process.env.SMTP_SECURE;
  const secure = secureValue
    ? String(secureValue).toLowerCase() === 'true'
    : port === 465;

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
  });
}

async function dispatchOtpEmail(email, code, purpose) {
  const mailer = getMailer();
  if (!mailer) {
    const error = new Error('SMTP is not configured.');
    error.code = 'SMTP_NOT_CONFIGURED';
    throw error;
  }

  const isReset = purpose === 'RESET_PASSWORD';
  const subject = isReset
    ? 'ZEDCLASS password reset code'
    : 'ZEDCLASS lecturer verification code';
  const text =
    'Your ZEDCLASS 6-digit verification code is: ' + code + '\n\n' +
    'This code expires in 15 minutes and can only be used once. ' +
    'If you did not request it, you can ignore this email.';

  await mailer.sendMail({
    from: process.env.SMTP_FROM || '"ZEDCLASS" <' + process.env.SMTP_USER + '>',
    to: email,
    subject,
    text,
  });
}

// POST /api/auth/send-otp
router.post('/send-otp', async (req, res) => {
  try {
    const { purpose } = req.body;
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';

    if (!email || !['REGISTER', 'RESET_PASSWORD'].includes(purpose)) {
      return res.status(400).json({ error: 'A valid email and OTP purpose are required.' });
    }
    if (!isAllowedLecturerEmail(email)) {
      return res.status(400).json({
        error: 'Only @gmail.com, @outlook.com, and @yahoo.com accounts are allowed.',
      });
    }

    const existing = await prisma.lecturer.findUnique({ where: { email } });
    if (purpose === 'REGISTER' && existing) {
      return res.status(409).json({ error: 'An account with this email already exists. Please log in.' });
    }
    if (purpose === 'RESET_PASSWORD' && !existing) {
      return res.json({ message: 'If a lecturer account exists for that address, a reset code has been sent.' });
    }

    const recentRequests = await prisma.emailOtp.count({
      where: {
        email,
        purpose,
        createdAt: { gt: new Date(Date.now() - 15 * 60 * 1000) },
      },
    });
    if (recentRequests >= 3) {
      return res.status(429).json({ error: 'Too many code requests. Please wait 15 minutes and try again.' });
    }

    await prisma.emailOtp.updateMany({
      where: { email, purpose, used: false },
      data: { used: true },
    });
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const otp = await prisma.emailOtp.create({
      data: {
        email,
        codeHash: hashOtp(code),
        purpose,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      },
    });

    try {
      await dispatchOtpEmail(email, code, purpose);
    } catch (mailError) {
      await prisma.emailOtp.update({ where: { id: otp.id }, data: { used: true } });
      console.error('ZEDCLASS OTP email delivery failed:', mailError.message);
      return res.status(503).json({
        error: 'Email delivery is not configured or is temporarily unavailable. Please try again later.',
      });
    }

    return res.json({
      message: purpose === 'RESET_PASSWORD'
        ? 'If a lecturer account exists for that address, a reset code has been sent.'
        : 'A verification code has been sent. Check your inbox and spam folder.',
    });
  } catch (err) {
    console.error('ZEDCLASS OTP request failed:', err.message);
    return res.status(500).json({ error: 'Unable to create a verification code right now.' });
  }
});

// POST /api/auth/register
router.post('/register', async (req, res) => {
  try {
    const { fullName, password, otpCode } = req.body;
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';

    if (!fullName || !email || !password || !otpCode) {
      return res.status(400).json({ error: 'Full name, email, password, and 6-digit email code are required.' });
    }
    if (!isAllowedLecturerEmail(email)) {
      return res.status(400).json({ error: 'Only @gmail.com, @outlook.com, and @yahoo.com accounts are allowed.' });
    }
    if (!isStrongPassword(password)) {
      return res.status(400).json({ error: 'Use at least 8 characters, including a number and a symbol.' });
    }

    const codeHash = hashOtp(otpCode);
    const validOtp = await prisma.emailOtp.findFirst({
      where: {
        email,
        codeHash,
        purpose: 'REGISTER',
        used: false,
        attempts: { lt: 5 },
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!validOtp) {
      const latestOtp = await prisma.emailOtp.findFirst({
        where: { email, purpose: 'REGISTER', used: false, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: 'desc' },
      });
      if (latestOtp && latestOtp.attempts < 5) {
        await prisma.emailOtp.update({
          where: { id: latestOtp.id },
          data: { attempts: { increment: 1 } },
        });
      }
      return res.status(400).json({ error: 'Invalid or expired email verification code.' });
    }

    const existing = await prisma.lecturer.findUnique({ where: { email } });
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const [, lecturer] = await prisma.$transaction([
      prisma.emailOtp.update({ where: { id: validOtp.id }, data: { used: true } }),
      prisma.lecturer.create({
        data: { fullName: fullName.trim(), email, passwordHash },
      }),
    ]);

    const token = jwt.sign(
      { id: lecturer.id, email: lecturer.email, fullName: lecturer.fullName },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    return res.status(201).json({
      token,
      lecturer: { id: lecturer.id, fullName: lecturer.fullName, email: lecturer.email },
      calendarYear: getZambianCalendarYear(),
    });
  } catch (err) {
    console.error('ZEDCLASS registration failed:', err.message);
    return res.status(500).json({ error: 'Registration failed. Please try again.' });
  }
});

// POST /api/auth/reset-password
router.post('/reset-password', async (req, res) => {
  try {
    const { otpCode, newPassword } = req.body;
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';

    if (!email || !otpCode || !newPassword) {
      return res.status(400).json({ error: 'Email, verification code, and new password are required.' });
    }
    if (!isAllowedLecturerEmail(email)) {
      return res.status(400).json({ error: 'Only @gmail.com, @outlook.com, and @yahoo.com accounts are allowed.' });
    }
    if (!isStrongPassword(newPassword)) {
      return res.status(400).json({ error: 'Use at least 8 characters, including a number and a symbol.' });
    }

    const validOtp = await prisma.emailOtp.findFirst({
      where: {
        email,
        codeHash: hashOtp(otpCode),
        purpose: 'RESET_PASSWORD',
        used: false,
        attempts: { lt: 5 },
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!validOtp) {
      const latestOtp = await prisma.emailOtp.findFirst({
        where: { email, purpose: 'RESET_PASSWORD', used: false, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: 'desc' },
      });
      if (latestOtp && latestOtp.attempts < 5) {
        await prisma.emailOtp.update({
          where: { id: latestOtp.id },
          data: { attempts: { increment: 1 } },
        });
      }
      return res.status(400).json({ error: 'Invalid or expired password reset code.' });
    }

    const lecturer = await prisma.lecturer.findUnique({ where: { email } });
    if (!lecturer) {
      return res.status(400).json({ error: 'Invalid or expired password reset code.' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await prisma.$transaction([
      prisma.emailOtp.update({ where: { id: validOtp.id }, data: { used: true } }),
      prisma.lecturer.update({ where: { id: lecturer.id }, data: { passwordHash } }),
    ]);

    return res.json({ message: 'Password updated. You can now log in with your new password.' });
  } catch (err) {
    console.error('ZEDCLASS password reset failed:', err.message);
    return res.status(500).json({ error: 'Unable to reset the password right now.' });
  }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { email: rawEmail, password } = req.body;
    const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const lecturer = await prisma.lecturer.findUnique({ where: { email } });
    if (!lecturer || !(await bcrypt.compare(password, lecturer.passwordHash))) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const token = jwt.sign(
      { id: lecturer.id, email: lecturer.email, fullName: lecturer.fullName },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    return res.json({
      token,
      lecturer: { id: lecturer.id, fullName: lecturer.fullName, email: lecturer.email },
      calendarYear: getZambianCalendarYear(),
    });
  } catch (err) {
    console.error('ZEDCLASS login failed:', err.message);
    return res.status(500).json({ error: 'Login failed. Please try again.' });
  }
});

module.exports = router;