const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const prisma = require('../config/db');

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

const router = express.Router();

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
  if (status === 'ATTENDING' && totalMinutesInRange >= 60 && randomChecksPassed >= 2) {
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

  return {
    status,
    sessionActive: record.session.isActive && serverNow <= new Date(record.session.expiresAt),
    distanceMeters: Math.round(distance),
    withinRange: isWithinRange,
    totalMinutesInRange,
    minutesOutOfRange,
    randomChecksPassed,
    nextRandomCheckAt,
  };
}

router.get('/session/:sessionToken', async (req, res) => {
  try {
    const { sessionToken } = req.params;
    const { lat, lng } = req.query;
    if (!lat || !lng) return res.status(400).json({ error: 'GPS coordinates (lat, lng) are required.' });

    const session = await prisma.attendanceSession.findUnique({
      where: { sessionToken },
      include: { class: true },
    });
    if (!session || !session.isActive) {
      return res.status(404).json({ error: 'This attendance session is invalid or has already ended.' });
    }

    const now = new Date();
    if (now > new Date(session.expiresAt)) {
      return res.status(410).json({ error: 'This QR code has expired (120-minute limit reached).' });
    }

    const distance = getDistanceMeters(session.centerLat, session.centerLng, Number(lat), Number(lng));
    if (distance > session.radiusMeters) {
      return res.status(403).json({
        error: `Out of bounds (${Math.round(distance)}m away). Must be within 100m.`,
        distanceMeters: Math.round(distance),
      });
    }

    res.json({
      sessionId: session.id,
      className: session.class.className,
      courseName: session.class.courseName,
      yearOfStudy: session.class.yearOfStudy,
      distanceMeters: Math.round(distance),
      remainingSeconds: Math.max(0, Math.floor((new Date(session.expiresAt) - now) / 1000)),
      expiresAt: session.expiresAt,
    });
  } catch (err) {
    res.status(500).json({ error: `Failed to validate QR session: ${err.message}` });
  }
});

router.post('/checkin', async (req, res) => {
  try {
    const { sessionToken, studentId, fullName, pin, lat, lng, isFirstTime } = req.body;
    if (!sessionToken || !studentId || !pin || lat === undefined || lng === undefined) {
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
        error: `Access denied: You are ${Math.round(distance)}m away (must be within 100m).`,
      });
    }

    const cleanStudentId = String(studentId).trim();
    let student = await prisma.student.findUnique({ where: { studentId: cleanStudentId } });
    if (isFirstTime) {
      if (student && student.pinHash !== 'OFFLINE_CREATED') {
        return res.status(409).json({ error: 'This Student ID is already registered. Please log in with your PIN.' });
      }
      if (!fullName || !fullName.trim()) {
        return res.status(400).json({ error: 'Full Name is required for first-time registration.' });
      }
      const pinHash = await bcrypt.hash(String(pin), 10);
      if (student) {
        student = await prisma.student.update({
          where: { id: student.id },
          data: { fullName: fullName.trim(), pinHash },
        });
      } else {
        student = await prisma.student.create({
          data: {
            studentId: cleanStudentId,
            fullName: fullName.trim(),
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
        error: 'Your attendance for this session was cancelled after leaving the 100m range for over 15 minutes. Contact your lecturer.',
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
      req.app.get('io')?.to('lecturer:' + session.class.lecturerId).emit('attendance:checked-in', {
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
      remainingSeconds: Math.max(0, Math.floor((new Date(session.expiresAt) - now) / 1000)),
      expiresAt: session.expiresAt,
    });
  } catch (err) {
    res.status(500).json({ error: `Student check-in failed: ${err.message}` });
  }
});

router.post('/ping', async (req, res) => {
  try {
    const { recordId, lat, lng, pingType } = req.body;
    if (!recordId || !isValidCoordinatePair(lat, lng)) {
      return res.status(400).json({ error: 'recordId and valid GPS coordinates are required.' });
    }
    res.json(await evaluateLocationPing(recordId, lat, lng, pingType));
  } catch (err) {
    res.status(500).json({ error: `Location ping failed: ${err.message}` });
  }
});

router.post('/sync-pings', async (req, res) => {
  try {
    const { recordId, pings } = req.body;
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
        ping.pingType || 'OFFLINE_QUEUED',
        { allowRandomCheck: false, capturedAt: ping.capturedAt || null }
      );
    }
    res.json({ syncedCount: pings.length, latest: latestResult });
  } catch (err) {
    res.status(500).json({ error: `Failed to sync offline pings: ${err.message}` });
  }
});

router.post('/checkout', async (req, res) => {
  try {
    const { recordId, lat, lng } = req.body;
    if (!recordId || !isValidCoordinatePair(lat, lng)) {
      return res.status(400).json({ error: 'recordId and valid GPS coordinates are required.' });
    }
    const record = await prisma.attendanceRecord.findUnique({
      where: { id: recordId },
      include: { session: true },
    });
    if (!record) return res.status(404).json({ error: 'Attendance record not found.' });
    if (record.status === 'ABSENT') {
      return res.status(403).json({ error: 'Attendance cancelled: left 100m radius for over 15 minutes.' });
    }

    const distance = getDistanceMeters(record.session.centerLat, record.session.centerLng, Number(lat), Number(lng));
    if (distance > record.session.radiusMeters) {
      return res.status(403).json({ error: 'You must be within 100m of the lecturer to confirm attendance.' });
    }

    if ((record.randomChecksPassed || 0) < 2) {
      return res.status(400).json({
        error: `Two successful scheduled location checks are required (currently ${record.randomChecksPassed || 0}/2).`,
      });
    }

    const now = new Date();
    const lastPingMs = record.lastPingTime ? new Date(record.lastPingTime).getTime() : new Date(record.checkInTime).getTime();
    const tailMins = Math.max(0, Math.floor((now.getTime() - lastPingMs) / 60000));
    const effectiveMinutesInRange = record.totalMinutesInRange + (tailMins <= 5 ? tailMins : 0);

    if (effectiveMinutesInRange < 50) {
      return res.status(400).json({
        error: `Minimum 50 verified minutes in range required (currently ${effectiveMinutesInRange} mins).`,
      });
    }

    const updated = await prisma.attendanceRecord.update({
      where: { id: record.id },
      data: { status: 'ATTENDED', totalMinutesInRange: effectiveMinutesInRange, checkOutTime: now },
    });
    res.json({
      message: `Attendance confirmed (${effectiveMinutesInRange} mins attended). You are now logged out.`,
      record: updated,
    });
  } catch (err) {
    res.status(500).json({ error: `Checkout failed: ${err.message}` });
  }
});

module.exports = router;
