const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const prisma = require('../config/db');
const { hashOtp, isValidEmailAddress, sendOtpEmail } = require('../utils/otpEmail');
const { announceCheckIn, announceCheckOut } = require('../utils/liveEvents');

function getDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371e3;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dp = ((lat2 - lat1) * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isValidCoordinatePair(lat, lng) {
  if (lat === undefined || lat === null || String(lat).trim() === '' || lng === undefined || lng === null || String(lng).trim() === '') return false;
  const latitude = Number(lat);
  const longitude = Number(lng);
  return Number.isFinite(latitude) && Number.isFinite(longitude) &&
    latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
}

const { emailCodeLimiter, studentAttemptLimiter, locationUpdateLimiter } = require('../middleware/rateLimit');
const { requiredMinutes, sessionMinutes, REQUIRED_RANDOM_CHECKS, ATTENDANCE_PERCENT } = require('../utils/attendanceRule');
const router = express.Router();

function cleanEmail(value) {
  return typeof value === 'string' && value.length <= 254 ? value.trim().toLowerCase() : '';
}

// Every value that reaches a database query must be a plain string of a sensible size,
// so objects like {"not": ""} can never be smuggled into a Prisma filter.
function cleanText(value, maxLength) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const text = String(value).trim();
  return text.length <= maxLength ? text : '';
}
const cleanToken = (value) => (typeof value === 'string' && /^[a-f0-9]{16,64}$/i.test(value) ? value : '');
const cleanRecordId = (value) => (typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value) ? value : '');
const toStudentId = (value) => cleanText(value, 40);
function cleanPersonName(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100);
}

async function findStudentOtp(email, purpose, code) {
  const valid = await prisma.emailOtp.findFirst({
    where: {
      email,
      codeHash: hashOtp(code),
      purpose,
      used: false,
      attempts: { lt: 5 },
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: 'desc' },
  });
  if (valid) return valid;

  const latest = await prisma.emailOtp.findFirst({
    where: { email, purpose, used: false, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  });
  if (latest && latest.attempts < 5) {
    await prisma.emailOtp.update({
      where: { id: latest.id },
      data: { attempts: { increment: 1 } },
    });
  }
  return null;
}

async function issueStudentOtp(email, purpose) {
  const recentRequests = await prisma.emailOtp.count({
    where: {
      email,
      purpose,
      createdAt: { gt: new Date(Date.now() - 15 * 60 * 1000) },
    },
  });
  if (recentRequests >= 3) {
    const error = new Error('Too many code requests. Wait 15 minutes and try again.');
    error.code = 'OTP_RATE_LIMIT';
    throw error;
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
    await sendOtpEmail(email, code, purpose);
  } catch (error) {
    await prisma.emailOtp.update({ where: { id: otp.id }, data: { used: true } });
    throw error;
  }
}

function genericRecoveryMessage() {
  return 'If your student record has a verified recovery email, a code has been sent.';
}

async function validateStudentSessionLocation(body, res) {
  const { lat, lng } = body;
  const sessionToken = cleanToken(body.sessionToken);
  if (!sessionToken || !isValidCoordinatePair(lat, lng)) {
    res.status(400).json({ error: 'The active session and your current location are required.' });
    return null;
  }

  const session = await prisma.attendanceSession.findUnique({ where: { sessionToken } });
  if (!session || !session.isActive || new Date() > new Date(session.expiresAt)) {
    res.status(410).json({ error: 'This class session has expired or is inactive.' });
    return null;
  }

  const distance = getDistanceMeters(session.centerLat, session.centerLng, Number(lat), Number(lng));
  if (distance > session.radiusMeters) {
    res.status(403).json({ error: `PIN recovery and registration are available only within the ${session.radiusMeters}m classroom range.` });
    return null;
  }
  return session;
}

router.post('/send-otp', emailCodeLimiter, async (req, res) => {
  try {
    const session = await validateStudentSessionLocation(req.body, res);
    if (!session) return;
    const purpose = req.body.purpose;
    const email = cleanEmail(req.body.email);
    const studentId = toStudentId(req.body.studentId);

    if (!isValidEmailAddress(email) || !studentId) {
      return res.status(400).json({ error: 'A valid email address and Student ID are required.' });
    }
    if (!['STUDENT_REGISTER', 'STUDENT_RECOVERY_EMAIL'].includes(purpose)) {
      return res.status(400).json({ error: 'Unsupported student verification request.' });
    }

    const student = await prisma.student.findUnique({ where: { studentId } });
    if (purpose === 'STUDENT_REGISTER') {
      if (student && student.pinHash !== 'OFFLINE_CREATED') {
        return res.status(409).json({ error: 'This Student ID is already registered. Choose Returning Student.' });
      }
    } else {
      if (!student || student.pinHash === 'OFFLINE_CREATED' || !req.body.pin ||
          !(await bcrypt.compare(String(req.body.pin), student.pinHash))) {
        return res.status(401).json({ error: 'Enter the current Student ID and PIN to change a recovery email.' });
      }
    }

    const emailOwner = await prisma.student.findUnique({ where: { email } });
    if (emailOwner && emailOwner.studentId !== studentId) {
      return res.status(409).json({ error: 'That email is already linked to another student account.' });
    }

    await issueStudentOtp(email, purpose);
    return res.json({ message: 'A 6-digit code has been sent. Check your inbox and spam folder.' });
  } catch (error) {
    console.error('Student email code delivery failed:', error.message);
    if (error.code === 'OTP_RATE_LIMIT') {
      return res.status(429).json({ error: error.message });
    }
    return res.status(503).json({ error: 'Email delivery is not configured or is temporarily unavailable.' });
  }
});

router.post('/recovery/send-code', emailCodeLimiter, async (req, res) => {
  const identifier = cleanText(req.body.identifier, 254);
  if (!identifier) return res.status(400).json({ error: 'Enter your Student ID or recovery email.' });

  try {
    const session = await validateStudentSessionLocation(req.body, res);
    if (!session) return;
    const student = identifier.includes('@')
      ? await prisma.student.findUnique({ where: { email: cleanEmail(identifier) } })
      : await prisma.student.findUnique({ where: { studentId: identifier } });

    if (!student || !student.email || !student.emailVerifiedAt) {
      return res.json({ message: genericRecoveryMessage() });
    }

    await issueStudentOtp(student.email, 'STUDENT_PIN_RESET');
    return res.json({ message: genericRecoveryMessage() });
  } catch (error) {
    console.error('Student PIN recovery code delivery failed:', error.message);
    if (error.code === 'OTP_RATE_LIMIT') {
      return res.status(429).json({ error: error.message });
    }
    return res.status(503).json({ error: 'Email delivery is temporarily unavailable. Try again later.' });
  }
});

router.post('/recovery/reset-pin', studentAttemptLimiter, async (req, res) => {
  try {
    const session = await validateStudentSessionLocation(req.body, res);
    if (!session) return;
    const identifier = cleanText(req.body.identifier, 254);
    const otpCode = cleanText(req.body.otpCode, 6);
    const newPin = String(req.body.newPin || '');
    if (!identifier || !/^\d{6}$/.test(otpCode) || !/^[a-zA-Z0-9]{1,6}$/.test(newPin)) {
      return res.status(400).json({ error: 'Enter your Student ID or email, the 6-digit code, and a 1–6 character PIN.' });
    }

    const student = identifier.includes('@')
      ? await prisma.student.findUnique({ where: { email: cleanEmail(identifier) } })
      : await prisma.student.findUnique({ where: { studentId: identifier } });
    if (!student || !student.email || !student.emailVerifiedAt) {
      return res.status(400).json({ error: 'Invalid or expired reset code.' });
    }

    const validOtp = await findStudentOtp(student.email, 'STUDENT_PIN_RESET', otpCode);
    if (!validOtp) return res.status(400).json({ error: 'Invalid or expired reset code.' });

    const pinHash = await bcrypt.hash(newPin, 10);
    await prisma.$transaction([
      prisma.emailOtp.update({ where: { id: validOtp.id }, data: { used: true } }),
      prisma.student.update({ where: { id: student.id }, data: { pinHash } }),
    ]);
    return res.json({ message: 'PIN updated. You can now check in with your new PIN.' });
  } catch (error) {
    console.error('Student PIN reset failed:', error.message);
    return res.status(500).json({ error: 'Unable to reset your PIN right now.' });
  }
});

router.post('/recovery-email/verify', studentAttemptLimiter, async (req, res) => {
  try {
    const session = await validateStudentSessionLocation(req.body, res);
    if (!session) return;
    const studentId = toStudentId(req.body.studentId);
    const email = cleanEmail(req.body.email);
    const pin = cleanText(req.body.pin, 6);
    const otpCode = cleanText(req.body.otpCode, 6);
    if (!studentId || !isValidEmailAddress(email) || !pin || !/^\d{6}$/.test(otpCode)) {
      return res.status(400).json({ error: 'Student ID, current PIN, email, and 6-digit code are required.' });
    }

    const student = await prisma.student.findUnique({ where: { studentId } });
    if (!student || student.pinHash === 'OFFLINE_CREATED' ||
        !(await bcrypt.compare(pin, student.pinHash))) {
      return res.status(401).json({ error: 'Student ID or current PIN is incorrect.' });
    }

    const emailOwner = await prisma.student.findUnique({ where: { email } });
    if (emailOwner && emailOwner.id !== student.id) {
      return res.status(409).json({ error: 'That email is already linked to another student account.' });
    }

    const validOtp = await findStudentOtp(email, 'STUDENT_RECOVERY_EMAIL', otpCode);
    if (!validOtp) return res.status(400).json({ error: 'Invalid or expired email verification code.' });

    await prisma.$transaction([
      prisma.emailOtp.update({ where: { id: validOtp.id }, data: { used: true } }),
      prisma.student.update({
        where: { id: student.id },
        data: { email, emailVerifiedAt: new Date() },
      }),
    ]);
    return res.json({ message: 'Recovery email verified and saved to your student account.' });
  } catch (error) {
    console.error('Student recovery email verification failed:', error.message);
    return res.status(500).json({ error: 'Unable to save the recovery email right now.' });
  }
});

function randomCheckDelayMs() {
  return crypto.randomInt(5, 16) * 60 * 1000;
}

async function evaluateLocationPing(recordId, lat, lng, pingType, options = {}) {
  const { allowRandomCheck = true, capturedAt = null } = options;
  const record = await prisma.attendanceRecord.findUnique({
    where: { id: recordId },
    include: { session: true },
  });
  if (!record || record.status === 'ABSENT' || record.status === 'ATTENDED') {
    return {
      status: record?.status || 'ABSENT',
      sessionActive: Boolean(record?.session?.isActive),
      distanceMeters: 0,
      withinRange: false,
      totalMinutesInRange: record?.totalMinutesInRange || 0,
      minutesOutOfRange: record?.minutesOutOfRange || 0,
      randomChecksPassed: record?.randomChecksPassed || 0,
      nextRandomCheckAt: record?.nextRandomCheckAt || null,
    };
  }

  const serverNow = new Date();
  const eventTime = capturedAt ? new Date(capturedAt) : serverNow;
  if (!Number.isFinite(eventTime.getTime()) || eventTime > new Date(serverNow.getTime() + 60_000) || eventTime < new Date(record.checkInTime)) {
    throw new Error('Location sample time is invalid.');
  }
  if (eventTime > new Date(record.session.expiresAt)) {
    return {
      status: record.status,
      sessionActive: false,
      distanceMeters: 0,
      withinRange: false,
      totalMinutesInRange: record.totalMinutesInRange || 0,
      minutesOutOfRange: record.minutesOutOfRange || 0,
      randomChecksPassed: record.randomChecksPassed || 0,
      nextRandomCheckAt: record.nextRandomCheckAt || null,
    };
  }

  const distance = getDistanceMeters(
    record.session.centerLat,
    record.session.centerLng,
    Number(lat),
    Number(lng)
  );
  const isWithinRange = distance <= record.session.radiusMeters;
  if (capturedAt && record.lastPingTime && eventTime <= new Date(record.lastPingTime)) {
    return {
      status: record.status,
      sessionActive: record.session.isActive && serverNow <= new Date(record.session.expiresAt),
      distanceMeters: Math.round(distance),
      withinRange: isWithinRange,
      totalMinutesInRange: record.totalMinutesInRange || 0,
      minutesOutOfRange: record.minutesOutOfRange || 0,
      randomChecksPassed: record.randomChecksPassed || 0,
      nextRandomCheckAt: record.nextRandomCheckAt || null,
      duplicate: true,
    };
  }
  let randomChecksPassed = record.randomChecksPassed || 0;
  let nextRandomCheckAt = record.nextRandomCheckAt
    ? new Date(record.nextRandomCheckAt)
    : new Date(eventTime.getTime() + randomCheckDelayMs());
  const randomCheckDue = allowRandomCheck && nextRandomCheckAt <= eventTime;
  if (randomCheckDue) {
    nextRandomCheckAt = new Date(eventTime.getTime() + randomCheckDelayMs());
    if (isWithinRange) randomChecksPassed += 1;
  }

  await prisma.locationPing.create({
    data: {
      recordId: record.id,
      latitude: Number(lat),
      longitude: Number(lng),
      distanceMeters: Math.round(distance),
      isWithinRange,
      pingType: randomCheckDue
        ? 'RANDOM_CHECK'
        : (['CONTINUOUS_WATCH', 'INTERVAL_13M', 'FIRST_15M', 'LAST_15M'].includes(pingType) ? pingType : 'CONTINUOUS_WATCH'),
      recordedAt: eventTime,
    },
  });

  const prevPingMs = record.lastPingTime
    ? new Date(record.lastPingTime).getTime()
    : new Date(record.checkInTime).getTime();
  const deltaMins = Math.max(0, Math.floor((eventTime.getTime() - prevPingMs) / 60000));

  let minutesOutOfRange = record.minutesOutOfRange;
  let totalMinutesInRange = record.totalMinutesInRange;
  let status = record.status;

  if (!isWithinRange) {
    minutesOutOfRange += deltaMins;
  } else if (deltaMins > 15) {
    // Unaccounted tracking gap > 15 mins cannot be credited as in-range
    minutesOutOfRange += deltaMins;
  } else {
    totalMinutesInRange += deltaMins;
  }

  if (minutesOutOfRange > 15) {
    status = 'ABSENT';
  }

  let checkOutTime = record.checkOutTime;
  if (status === 'ATTENDING' && totalMinutesInRange >= sessionMinutes(record.session) && randomChecksPassed >= REQUIRED_RANDOM_CHECKS) {
    status = 'ATTENDED';
    checkOutTime = eventTime;
  }

  await prisma.attendanceRecord.update({
    where: { id: record.id },
    data: {
      totalMinutesInRange,
      minutesOutOfRange,
      lastPingTime: eventTime,
      lastKnownLat: Number(lat),
      lastKnownLng: Number(lng),
      randomChecksPassed,
      nextRandomCheckAt,
      status,
      checkOutTime,
    },
  });
  if (status === 'ATTENDED' && record.status !== 'ATTENDED') announceCheckOut(record.id, 'completed');

  return {
    status,
    sessionActive: record.session.isActive && serverNow <= new Date(record.session.expiresAt),
    distanceMeters: Math.round(distance),
    withinRange: isWithinRange,
    radiusMeters: record.session.radiusMeters,
    totalMinutesInRange,
    minutesOutOfRange,
    randomChecksPassed,
    nextRandomCheckAt,
    requiredMinutes: requiredMinutes(record.session),
    sessionMinutes: sessionMinutes(record.session),
  };
}

router.get('/session/:sessionToken', async (req, res) => {
  try {
    const sessionToken = cleanToken(req.params.sessionToken);
    const { lat, lng } = req.query;
    if (!sessionToken) return res.status(404).json({ error: 'This attendance session is invalid or has already ended.' });
    if (!isValidCoordinatePair(lat, lng)) return res.status(400).json({ error: 'GPS coordinates (lat, lng) are required.' });

    const session = await prisma.attendanceSession.findUnique({
      where: { sessionToken },
      include: { class: true },
    });
    if (!session || !session.isActive) {
      return res.status(404).json({ error: 'This attendance session is invalid or has already ended.' });
    }

    const now = new Date();
    if (now > new Date(session.expiresAt)) {
      return res.status(410).json({ error: 'This QR code has expired (class time limit reached).' });
    }

    const distance = getDistanceMeters(session.centerLat, session.centerLng, Number(lat), Number(lng));
    if (distance > session.radiusMeters) {
      return res.status(403).json({
        error: `Out of bounds (${Math.round(distance)}m away). Must be within ${session.radiusMeters}m.`,
        distanceMeters: Math.round(distance),
      });
    }

    res.json({
      sessionId: session.id,
      className: session.class.className,
      courseName: session.class.courseName,
      yearOfStudy: session.class.yearOfStudy,
      distanceMeters: Math.round(distance),
      radiusMeters: session.radiusMeters,
      remainingSeconds: Math.max(0, Math.floor((new Date(session.expiresAt) - now) / 1000)),
      expiresAt: session.expiresAt,
      requiredMinutes: requiredMinutes(session),
      sessionMinutes: sessionMinutes(session),
    });
  } catch (err) {
    console.error('QR session check failed:', err.message);
    res.status(500).json({ error: 'Could not check this class session. Please try again.' });
  }
});

router.post('/checkin', studentAttemptLimiter, async (req, res) => {
  try {
    const { lat, lng } = req.body;
    const isFirstTime = req.body.isFirstTime === true;
    const sessionToken = cleanToken(req.body.sessionToken);
    const studentId = toStudentId(req.body.studentId);
    const fullName = cleanPersonName(req.body.fullName);
    const pin = cleanText(req.body.pin, 6);
    const email = cleanEmail(req.body.email);
    const otpCode = cleanText(req.body.otpCode, 6);
    if (!sessionToken || !studentId || !pin || !isValidCoordinatePair(lat, lng)) {
      return res.status(400).json({ error: 'Student ID, PIN, session token, and GPS coordinates are required.' });
    }
    if (String(pin).length > 6 || !/^[a-zA-Z0-9]+$/.test(String(pin))) {
      return res.status(400).json({ error: 'PIN must be letters/numbers only and max 6 characters.' });
    }

    const session = await prisma.attendanceSession.findUnique({
      where: { sessionToken },
      include: { class: true },
    });
    if (!session || !session.isActive || new Date() > new Date(session.expiresAt)) {
      return res.status(410).json({ error: 'Session has expired or is inactive.' });
    }

    const distance = getDistanceMeters(session.centerLat, session.centerLng, Number(lat), Number(lng));
    if (distance > session.radiusMeters) {
      return res.status(403).json({
        error: `Access denied: You are ${Math.round(distance)}m away (must be within ${session.radiusMeters}m).`,
      });
    }

    const cleanStudentId = String(studentId).trim();
    let student = await prisma.student.findUnique({ where: { studentId: cleanStudentId } });
    if (isFirstTime) {
      if (student && student.pinHash !== 'OFFLINE_CREATED') {
        return res.status(409).json({ error: 'This Student ID is already registered. Please log in with your PIN.' });
      }
      if (!fullName) {
        return res.status(400).json({ error: 'Full Name is required for first-time registration.' });
      }
      if (!isValidEmailAddress(email) || !/^\d{6}$/.test(otpCode)) {
        return res.status(400).json({ error: 'Verify a recovery email with its 6-digit code before registering.' });
      }
      const emailOwner = await prisma.student.findUnique({ where: { email } });
      if (emailOwner && emailOwner.studentId !== cleanStudentId) {
        return res.status(409).json({ error: 'That email is already linked to another student account.' });
      }
      const registrationOtp = await findStudentOtp(email, 'STUDENT_REGISTER', otpCode);
      if (!registrationOtp) {
        return res.status(400).json({ error: 'Invalid or expired student email verification code.' });
      }
      await prisma.emailOtp.update({ where: { id: registrationOtp.id }, data: { used: true } });
      const pinHash = await bcrypt.hash(String(pin), 10);
      if (student) {
        student = await prisma.student.update({
          where: { id: student.id },
          data: { fullName, pinHash, email, emailVerifiedAt: new Date() },
        });
      } else {
        student = await prisma.student.create({
          data: {
            studentId: cleanStudentId,
            fullName,
            email,
            emailVerifiedAt: new Date(),
            pinHash,
          },
        });
      }
    } else {
      if (!student) {
        return res.status(404).json({ error: 'Student ID not found. Please select First-Time Registration.' });
      }
      if (!(await bcrypt.compare(String(pin), student.pinHash))) {
        return res.status(401).json({ error: 'Incorrect PIN password.' });
      }
    }

    const existingRecord = await prisma.attendanceRecord.findUnique({
      where: { sessionId_studentId: { sessionId: session.id, studentId: student.id } },
    });

    if (existingRecord?.status === 'ABSENT') {
      return res.status(403).json({
        error: `Your attendance for this session was cancelled after leaving the ${session.radiusMeters}m range for over 15 minutes. Contact your lecturer.`,
      });
    }

    const isNewCheckIn = !existingRecord;
    const now = new Date();
    const record = await prisma.attendanceRecord.upsert({
      where: { sessionId_studentId: { sessionId: session.id, studentId: student.id } },
      update: {
        lastPingTime: now,
        lastKnownLat: Number(lat),
        lastKnownLng: Number(lng),
      },
      create: {
        sessionId: session.id,
        studentId: student.id,
        checkInTime: now,
        lastPingTime: now,
        lastKnownLat: Number(lat),
        lastKnownLng: Number(lng),
        status: 'ATTENDING',
        totalMinutesInRange: 0,
        minutesOutOfRange: 0,
        randomChecksPassed: 0,
        nextRandomCheckAt: new Date(now.getTime() + randomCheckDelayMs()),
      },
    });

    await prisma.locationPing.create({
      data: {
        recordId: record.id,
        latitude: Number(lat),
        longitude: Number(lng),
        distanceMeters: Math.round(distance),
        isWithinRange: true,
        pingType: 'INITIAL',
        recordedAt: now,
      },
    });

    if (isNewCheckIn) {
      announceCheckIn({
        lecturerId: session.class.lecturerId,
        sessionId: session.id,
        courseName: session.class.courseName,
        className: session.class.className,
        studentId: student.studentId,
        studentName: student.fullName,
        checkInTime: record.checkInTime,
      });
    }

    res.json({
      message: 'Thanks for attending! Please note that you will be automatically logged out when the class ends.',
      recordId: record.id,
      checkInTime: record.checkInTime,
      studentName: student.fullName,
      status: record.status,
      totalMinutesInRange: record.totalMinutesInRange,
      randomChecksPassed: record.randomChecksPassed || 0,
      nextRandomCheckAt: record.nextRandomCheckAt,
      radiusMeters: session.radiusMeters,
      remainingSeconds: Math.max(0, Math.floor((new Date(session.expiresAt) - now) / 1000)),
      expiresAt: session.expiresAt,
      requiredMinutes: requiredMinutes(session),
      sessionMinutes: sessionMinutes(session),
    });
  } catch (err) {
    console.error('Student check-in failed:', err.message);
    res.status(500).json({ error: 'Check-in failed. Please try again.' });
  }
});

router.post('/ping', locationUpdateLimiter, async (req, res) => {
  try {
    const { lat, lng } = req.body;
    const recordId = cleanRecordId(req.body.recordId);
    const pingType = cleanText(req.body.pingType, 30) || undefined;
    if (!recordId || !isValidCoordinatePair(lat, lng)) {
      return res.status(400).json({ error: 'recordId and valid GPS coordinates are required.' });
    }
    res.json(await evaluateLocationPing(recordId, lat, lng, pingType));
  } catch (err) {
    console.error('Location ping failed:', err.message);
    res.status(500).json({ error: 'Could not record your location. Please try again.' });
  }
});

router.post('/sync-pings', locationUpdateLimiter, async (req, res) => {
  try {
    const { pings } = req.body;
    const recordId = cleanRecordId(req.body.recordId);
    if (!recordId || !Array.isArray(pings) || pings.length > 500) {
      return res.status(400).json({ error: 'recordId and a pings array of at most 500 items are required.' });
    }
    if (!pings.every((ping) => ping && isValidCoordinatePair(ping.lat, ping.lng))) {
      return res.status(400).json({ error: 'Every queued ping must contain valid GPS coordinates.' });
    }
    const hasCaptureTimes = pings.some((ping) => ping.capturedAt !== undefined && ping.capturedAt !== null);
    if (hasCaptureTimes) {
      let previousCaptureMs = 0;
      const nowMs = Date.now();
      for (const ping of pings) {
        const capturedMs = typeof ping.capturedAt === 'number' ? ping.capturedAt : Date.parse(ping.capturedAt);
        if (!Number.isFinite(capturedMs) || capturedMs <= previousCaptureMs || capturedMs > nowMs + 60_000) {
          return res.status(400).json({ error: 'Offline location samples must have valid, increasing capture times.' });
        }
        previousCaptureMs = capturedMs;
      }
    }

    let latestResult = null;
    for (const ping of pings) {
      latestResult = await evaluateLocationPing(
        recordId,
        ping.lat,
        ping.lng,
        cleanText(ping.pingType, 30) || 'OFFLINE_QUEUED',
        { allowRandomCheck: false, capturedAt: ping.capturedAt || null }
      );
    }
    res.json({ syncedCount: pings.length, latest: latestResult });
  } catch (err) {
    console.error('Offline ping sync failed:', err.message);
    res.status(500).json({ error: 'Could not sync your saved locations. Please try again.' });
  }
});

router.post('/checkout', locationUpdateLimiter, async (req, res) => {
  try {
    const { lat, lng } = req.body;
    const recordId = cleanRecordId(req.body.recordId);
    if (!recordId || !isValidCoordinatePair(lat, lng)) {
      return res.status(400).json({ error: 'recordId and valid GPS coordinates are required.' });
    }
    const record = await prisma.attendanceRecord.findUnique({
      where: { id: recordId },
      include: { session: true },
    });
    if (!record) return res.status(404).json({ error: 'Attendance record not found.' });
    if (record.status === 'ATTENDED') {
      return res.json({ message: `Attendance already confirmed (${record.totalMinutesInRange} mins attended).`, record });
    }
    if (record.status === 'ABSENT') {
      return res.status(403).json({ error: `Attendance cancelled: left ${record.session.radiusMeters}m radius for over 15 minutes.` });
    }

    const distance = getDistanceMeters(record.session.centerLat, record.session.centerLng, Number(lat), Number(lng));
    if (distance > record.session.radiusMeters) {
      return res.status(403).json({ error: `You must be within ${record.session.radiusMeters}m of the lecturer to confirm attendance.` });
    }

    if ((record.randomChecksPassed || 0) < REQUIRED_RANDOM_CHECKS) {
      return res.status(400).json({
        error: `Two successful scheduled location checks are required (currently ${record.randomChecksPassed || 0}/2).`,
      });
    }

    const now = new Date();
    const lastPingMs = record.lastPingTime ? new Date(record.lastPingTime).getTime() : new Date(record.checkInTime).getTime();
    const tailMins = Math.max(0, Math.floor((now.getTime() - lastPingMs) / 60000));
    const effectiveMinutesInRange = record.totalMinutesInRange + (tailMins <= 5 ? tailMins : 0);

    const needed = requiredMinutes(record.session);
    if (effectiveMinutesInRange < needed) {
      return res.status(400).json({
        error: `You need ${needed} verified minutes in range (${ATTENDANCE_PERCENT}% of the class). You have ${effectiveMinutesInRange} so far.`,
      });
    }

    const updated = await prisma.attendanceRecord.update({
      where: { id: record.id },
      data: { status: 'ATTENDED', totalMinutesInRange: effectiveMinutesInRange, checkOutTime: now },
    });
    announceCheckOut(record.id, 'confirmed');
    res.json({
      message: `Attendance confirmed (${effectiveMinutesInRange} mins attended). You are now logged out.`,
      record: updated,
    });
  } catch (err) {
    console.error('Student checkout failed:', err.message);
    res.status(500).json({ error: 'Could not confirm your attendance. Please try again.' });
  }
});

module.exports = router;
