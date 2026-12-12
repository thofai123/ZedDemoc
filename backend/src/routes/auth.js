const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { hashOtp, sendOtpEmail: dispatchOtpEmail } = require('../utils/otpEmail');
const prisma = require('../config/db');
const { getZambianCalendarYear } = require('../utils/helpers');

const { loginLimiter, accountActionLimiter, emailCodeLimiter } = require('../middleware/rateLimit');
const { signLecturerToken } = require('../middleware/auth');
const router = express.Router();
const isAllowedLecturerEmail = (email) =>
  /^[^\s@]+@(gmail\.com|outlook\.com|yahoo\.com)$/i.test(String(email || '').trim());

// bcrypt only uses the first 72 bytes, so longer passwords are refused rather than silently cut.
function isStrongPassword(password) {
  if (typeof password !== 'string') return false;
  return password.length >= 8 && Buffer.byteLength(password) <= 72 && /\d/.test(password) && /[^A-Za-z0-9\s]/.test(password);
}

function cleanEmailInput(value) {
  return typeof value === 'string' && value.length <= 254 ? value.trim().toLowerCase() : '';
}

// Names are shown back in the dashboard and reports: keep them short and free of control characters.
function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100);
}

const isOtpCode = (value) => typeof value === 'string' && /^\d{6}$/.test(value.trim());

// Compared against when the email is unknown, so a wrong email takes as long as a wrong password.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('zedclass-timing-equaliser', 10);

// POST /api/auth/send-otp
router.post('/send-otp', emailCodeLimiter, async (req, res) => {
  try {
    const { purpose } = req.body;
    const email = cleanEmailInput(req.body.email);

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
router.post('/register', accountActionLimiter, async (req, res) => {
  try {
    const { password } = req.body;
    const fullName = cleanName(req.body.fullName);
    const otpCode = isOtpCode(req.body.otpCode) ? req.body.otpCode.trim() : '';
    const email = cleanEmailInput(req.body.email);

    if (!fullName || !email || !password || !otpCode) {
      return res.status(400).json({ error: 'Full name, email, password, and 6-digit email code are required.' });
    }
    if (!isAllowedLecturerEmail(email)) {
      return res.status(400).json({ error: 'Only @gmail.com, @outlook.com, and @yahoo.com accounts are allowed.' });
    }
    if (!isStrongPassword(password)) {
      return res.status(400).json({ error: 'Use 8 to 72 characters, including a number and a symbol.' });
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
        data: { fullName, email, passwordHash },
      }),
    ]);

    const token = signLecturerToken(lecturer);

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
router.post('/reset-password', accountActionLimiter, async (req, res) => {
  try {
    const { newPassword } = req.body;
    const otpCode = isOtpCode(req.body.otpCode) ? req.body.otpCode.trim() : '';
    const email = cleanEmailInput(req.body.email);

    if (!email || !otpCode || !newPassword) {
      return res.status(400).json({ error: 'Email, verification code, and new password are required.' });
    }
    if (!isAllowedLecturerEmail(email)) {
      return res.status(400).json({ error: 'Only @gmail.com, @outlook.com, and @yahoo.com accounts are allowed.' });
    }
    if (!isStrongPassword(newPassword)) {
      return res.status(400).json({ error: 'Use 8 to 72 characters, including a number and a symbol.' });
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
router.post('/login', loginLimiter, async (req, res) => {
  try {
    const { password } = req.body;
    const email = cleanEmailInput(req.body.email);

    if (!email || typeof password !== 'string' || !password || password.length > 200) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const lecturer = await prisma.lecturer.findUnique({ where: { email } });
    const passwordMatches = await bcrypt.compare(password, lecturer ? lecturer.passwordHash : DUMMY_PASSWORD_HASH);
    if (!lecturer || !passwordMatches) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const token = signLecturerToken(lecturer);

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