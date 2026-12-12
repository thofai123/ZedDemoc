const express = require('express');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { ZipArchive } = require('archiver'); // archiver v8 API
const prisma = require('../config/db');
const { authenticateLecturer } = require('../middleware/auth');
const { archiveSessionToZip, summarizeAttendanceRecords } = require('../utils/helpers');
const { finalizeSessionRecords } = require('../utils/finalize');
const { DEFAULT_RADIUS, normalizeRadius, DEFAULT_DURATION, normalizeDuration } = require('../utils/geofence');

const { sessionMinutes } = require('../utils/attendanceRule');
const { toCsv } = require('../utils/attendanceStats');
const { DEFAULT_PUBLIC_ORIGIN, isAllowedOrigin, normalizeOrigin } = require('../middleware/security');

const router = express.Router();

function normalizeManualAttendanceMark(mark) {
  if (!mark || typeof mark !== 'object') return null;
  const studentId = typeof mark.studentId === 'string' ? mark.studentId.trim() : '';
  const fullName = typeof mark.fullName === 'string' ? mark.fullName.trim() : '';
  if (!studentId || studentId.length > 80 || !fullName || fullName.length > 120 ||
      !['ATTENDING', 'ATTENDED', 'ABSENT'].includes(mark.status)) return null;
  return { studentId, fullName, status: mark.status };
}

async function upsertManualAttendanceRecord(sessionId, mark) {
  let student = await prisma.student.findUnique({ where: { studentId: mark.studentId } });
  if (!student) {
    student = await prisma.student.create({
      data: { studentId: mark.studentId, fullName: mark.fullName, pinHash: 'OFFLINE_CREATED' },
    });
  }

  const markedAt = new Date();
  const session = await prisma.attendanceSession.findUnique({ where: { id: sessionId }, select: { startedAt: true, expiresAt: true } });
  const fullMinutes = sessionMinutes(session);
  return prisma.attendanceRecord.upsert({
    where: { sessionId_studentId: { sessionId, studentId: student.id } },
    update: {
      status: mark.status,
      manualLecturerEdit: true,
      totalMinutesInRange: mark.status === 'ATTENDED' ? fullMinutes : 0,
      checkOutTime: mark.status === 'ATTENDED' ? markedAt : null,
    },
    create: {
      sessionId,
      studentId: student.id,
      status: mark.status,
      totalMinutesInRange: mark.status === 'ATTENDED' ? fullMinutes : 0,
      manualLecturerEdit: true,
      checkInTime: markedAt,
      lastPingTime: markedAt,
      checkOutTime: mark.status === 'ATTENDED' ? markedAt : null,
    },
    include: { student: true },
  });
}

router.get('/active', authenticateLecturer, async (req, res) => {
  try {
    const now = new Date();
    const session = await prisma.attendanceSession.findFirst({
      where: {
        isActive: true,
        expiresAt: { gt: now },
        class: { lecturerId: req.lecturer.id },
      },
      include: {
        class: true,
        records: {
          include: { student: { select: { id: true, studentId: true, fullName: true } } },
          orderBy: { checkInTime: 'desc' },
        },
      },
      orderBy: { startedAt: 'desc' },
    });

    if (!session) return res.json({ session: null, remainingSeconds: 0 });

    const remainingSeconds = Math.max(0, Math.floor((new Date(session.expiresAt) - now) / 1000));
    res.json({ session, remainingSeconds });
  } catch (err) {
    res.status(500).json({ error: 'Failed to restore active session.' });
  }
});

router.get('/history', authenticateLecturer, async (req, res) => {
  try {
    const now = new Date();
    let startedAtFilter;
    let selectedDate = null;

    if (req.query.date !== undefined) {
      selectedDate = typeof req.query.date === 'string' ? req.query.date : '';
      const parts = selectedDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!parts) return res.status(400).json({ error: 'Choose a valid Zambia calendar date.' });
      const year = Number(parts[1]);
      const month = Number(parts[2]);
      const day = Number(parts[3]);
      const check = new Date(Date.UTC(year, month - 1, day));
      if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
        return res.status(400).json({ error: 'Choose a valid Zambia calendar date.' });
      }
      // Zambia uses CAT (UTC+2); use local-day boundaries independent of server timezone.
      const dayStartMs = Date.UTC(year, month - 1, day) - 2 * 60 * 60 * 1000;
      startedAtFilter = {
        gte: new Date(dayStartMs),
        lt: new Date(dayStartMs + 24 * 60 * 60 * 1000),
      };
    } else {
      const requestedDays = Number.parseInt(req.query.days, 10);
      const days = Number.isFinite(requestedDays) ? Math.min(365, Math.max(1, requestedDays)) : 30;
      startedAtFilter = { gte: new Date(now.getTime() - (days - 1) * 24 * 60 * 60 * 1000) };
    }

    const sessions = await prisma.attendanceSession.findMany({
      where: {
        class: { lecturerId: req.lecturer.id },
        startedAt: startedAtFilter,
      },
      include: {
        class: { select: { id: true, className: true, courseName: true, yearOfStudy: true, calendarYear: true } },
        archive: { select: { id: true, fileName: true, calendarYear: true } },
        records: {
          orderBy: { checkInTime: 'asc' },
          include: { student: { select: { id: true, studentId: true, fullName: true } } },
        },
      },
      orderBy: [{ startedAt: 'desc' }, { id: 'asc' }],
    });

    res.json({
      selectedDate,
      timeZone: 'Africa/Lusaka',
      sessions: sessions.map((session) => {
        const expiry = new Date(session.expiresAt);
        const endedAt = session.isActive ? new Date(Math.min(now.getTime(), expiry.getTime())) : expiry;
        const records = session.records.map((record) => ({
          id: record.id,
          student: record.student,
          status: record.status,
          checkInTime: record.checkInTime,
          checkOutTime: record.checkOutTime,
          totalMinutesInRange: record.totalMinutesInRange,
          minutesOutOfRange: record.minutesOutOfRange,
          manualLecturerEdit: record.manualLecturerEdit,
        }));
        return {
          id: session.id,
          startedAt: session.startedAt,
          endedAt: session.isActive && expiry > now ? null : endedAt,
          isActive: session.isActive && expiry > now,
          durationMinutes: Math.max(0, Math.round((endedAt.getTime() - new Date(session.startedAt).getTime()) / 60000)),
          class: session.class,
          archive: session.archive,
          totalStudents: records.length,
          attendedCount: records.filter((record) => record.status === 'ATTENDED').length,
          attendingCount: records.filter((record) => record.status === 'ATTENDING').length,
          absentCount: records.filter((record) => record.status === 'ABSENT').length,
          averageMinutesInRange: records.length
            ? Math.round(records.reduce((sum, record) => sum + (record.totalMinutesInRange || 0), 0) / records.length)
            : 0,
          records,
        };
      }),
    });
  } catch (err) {
    console.error('Session history error:', err.message);
    res.status(500).json({ error: 'Failed to load session history.' });
  }
});
router.post('/start', authenticateLecturer, async (req, res) => {
  try {
    const { centerLat, centerLng, clientOrigin } = req.body;
    const classId = typeof req.body.classId === 'string' ? req.body.classId : '';
    const lat = Number(centerLat);
    const lng = Number(centerLng);
    if (!classId || centerLat === null || centerLng === null || centerLat === '' || centerLng === '' ||
        !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return res.status(400).json({ error: 'classId and a valid classroom location are required.' });
    }

    const targetClass = await prisma.class.findFirst({
      where: { id: classId, lecturerId: req.lecturer.id },
    });
    if (!targetClass) return res.status(404).json({ error: 'Class not found or unauthorized.' });

    const now = new Date();
    const prevActive = await prisma.attendanceSession.findMany({
      where: { isActive: true, class: { lecturerId: req.lecturer.id } },
    });
    for (const s of prevActive) {
      await finalizeSessionRecords(s.id, now);
      await prisma.attendanceSession.update({
        where: { id: s.id },
        data: { isActive: false, expiresAt: now },
      });
    }

    // Radius and duration are fixed per session from the lecturer's current settings.
    const lecturerSettings = await prisma.lecturer.findUnique({
      where: { id: req.lecturer.id },
      select: { geofenceRadiusMeters: true, sessionDurationMinutes: true },
    });
    const radiusMeters = normalizeRadius(lecturerSettings?.geofenceRadiusMeters) ?? DEFAULT_RADIUS;
    const durationMinutes = normalizeDuration(lecturerSettings?.sessionDurationMinutes) ?? DEFAULT_DURATION;

    const sessionToken = crypto.randomBytes(16).toString('hex');
    // Only our own web addresses may appear in a student QR code.
    const requestedOrigin = normalizeOrigin(clientOrigin);
    const cleanOrigin = requestedOrigin && requestedOrigin.startsWith('https://') && !requestedOrigin.includes('localhost') &&
      isAllowedOrigin(requestedOrigin)
      ? requestedOrigin
      : DEFAULT_PUBLIC_ORIGIN;
    const fallbackUrl = `${cleanOrigin}/student?token=${sessionToken}`;
    const qrCodeData = await QRCode.toDataURL(fallbackUrl, { width: 320, margin: 2 });

    const startedAt = now;
    const expiresAt = new Date(startedAt.getTime() + durationMinutes * 60 * 1000);

    const session = await prisma.attendanceSession.create({
      data: {
        classId,
        sessionToken,
        qrCodeData,
        fallbackUrl,
        centerLat: lat,
        centerLng: lng,
        radiusMeters,
        startedAt,
        expiresAt,
        isActive: true,
      },
      include: { class: true },
    });

    res.status(201).json({ session });
  } catch (err) {
    console.error('Failed to start attendance session.', err.message);
    res.status(500).json({ error: 'Failed to start attendance session.' });
  }
});

router.get('/:id/live', authenticateLecturer, async (req, res) => {
  try {
    const session = await prisma.attendanceSession.findFirst({
      where: { id: String(req.params.id), class: { lecturerId: req.lecturer.id } },
      include: {
        class: true,
        records: {
          include: { student: { select: { id: true, studentId: true, fullName: true } } },
          orderBy: { checkInTime: 'desc' },
        },
      },
    });
    if (!session) return res.status(404).json({ error: 'Session not found.' });

    const now = new Date();
    const remainingSeconds = Math.max(0, Math.floor((new Date(session.expiresAt) - now) / 1000));
    res.json({ session, remainingSeconds });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch live session.' });
  }
});

router.post('/:id/offline-mark', authenticateLecturer, async (req, res) => {
  try {
    const session = await prisma.attendanceSession.findFirst({
      where: { id: req.params.id, class: { lecturerId: req.lecturer.id } },
    });
    if (!session) return res.status(404).json({ error: 'Session not found.' });

    const mark = normalizeManualAttendanceMark(req.body);
    if (!mark) {
      return res.status(400).json({ error: 'Enter a student ID (max 80 characters), full name (max 120 characters), and valid attendance status.' });
    }

    const record = await upsertManualAttendanceRecord(session.id, mark);
    await prisma.attendanceSession.update({ where: { id: session.id }, data: { isOfflineSync: true } });
    if (!session.isActive) await archiveSessionToZip(session.id, { force: true });
    res.json({ message: 'Manual attendance record saved.', record });
  } catch (err) {
    console.error('Failed to save manual attendance record.', err.message);
    res.status(500).json({ error: 'Failed to save manual attendance record.' });
  }
});

router.post('/:id/offline-marks/sync', authenticateLecturer, async (req, res) => {
  try {
    const session = await prisma.attendanceSession.findFirst({
      where: { id: req.params.id, class: { lecturerId: req.lecturer.id } },
    });
    if (!session) return res.status(404).json({ error: 'Session not found.' });

    const { marks } = req.body;
    if (!Array.isArray(marks) || marks.length < 1 || marks.length > 500) {
      return res.status(400).json({ error: 'Provide between 1 and 500 queued attendance changes.' });
    }
    const normalizedMarks = marks.map(normalizeManualAttendanceMark);
    if (normalizedMarks.some((mark) => !mark)) {
      return res.status(400).json({ error: 'Every queued change must include a valid student ID, full name, and attendance status.' });
    }

    const records = [];
    for (const mark of normalizedMarks) {
      records.push(await upsertManualAttendanceRecord(session.id, mark));
    }
    await prisma.attendanceSession.update({ where: { id: session.id }, data: { isOfflineSync: true } });
    if (!session.isActive) await archiveSessionToZip(session.id, { force: true });

    res.json({ message: 'Queued manual attendance changes saved.', syncedCount: records.length, records });
  } catch (err) {
    console.error('Failed to sync manual attendance changes.', err.message);
    res.status(500).json({ error: 'Failed to sync manual attendance changes.' });
  }
});
router.delete('/:id/cancel', authenticateLecturer, async (req, res) => {
  try {
    const session = await prisma.attendanceSession.findFirst({
      where: { id: req.params.id, class: { lecturerId: req.lecturer.id } },
    });
    if (!session) return res.status(404).json({ error: 'Session not found.' });

    await prisma.attendanceSession.delete({ where: { id: req.params.id } });
    res.json({ message: 'Class session cancelled and stopped.' });
  } catch (err) {
    console.error('Failed to cancel class session.', err.message);
    res.status(500).json({ error: 'Failed to cancel class session.' });
  }
});

router.post('/:id/end', authenticateLecturer, async (req, res) => {
  try {
    const owned = await prisma.attendanceSession.findFirst({
      where: { id: String(req.params.id), class: { lecturerId: req.lecturer.id } },
      select: { id: true },
    });
    if (!owned) return res.status(404).json({ error: 'Session not found.' });
    const endTime = new Date();
    await finalizeSessionRecords(owned.id, endTime);
    await prisma.attendanceSession.update({
      where: { id: owned.id },
      data: { isActive: false, expiresAt: endTime },
    });
    const archive = await archiveSessionToZip(owned.id);
    res.json({ message: 'Session ended, records finalized, and compressed into daily archive.', archive });
  } catch (err) {
    console.error('Failed to close and archive session.', err.message);
    res.status(500).json({ error: 'Failed to close and archive session.' });
  }
});

router.get('/archives/list', authenticateLecturer, async (req, res) => {
  try {
    const archives = await prisma.sessionArchive.findMany({
      where: { lecturerId: req.lecturer.id },
      include: { session: { include: { class: true } } },
      orderBy: [{ createdAt: 'desc' }, { fileName: 'asc' }],
    });
    res.json({ archives });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load archives.' });
  }
});

// Stream ZIP directly from PostgreSQL records so archives survive Railway redeploys forever
router.get('/archives/:archiveId/download', authenticateLecturer, async (req, res) => {
  try {
    const archive = await prisma.sessionArchive.findFirst({
      where: { id: req.params.archiveId, lecturerId: req.lecturer.id },
      include: {
        session: {
          include: {
            class: true,
            records: { include: { student: true }, orderBy: { checkInTime: 'asc' } },
          },
        },
      },
    });
    if (!archive || !archive.session) return res.status(404).json({ error: 'Archive not found.' });

    const s = archive.session;
    const headers = ['Student ID', 'Full Name', 'Check-In', 'Check-Out', 'Mins In Range', 'Out of Range Mins', 'Status', 'Manual Edit'];
    const rows = s.records.map((r) => [
      r.student.studentId,
      r.student.fullName,
      new Date(r.checkInTime).toISOString(),
      r.checkOutTime ? new Date(r.checkOutTime).toISOString() : '',
      r.totalMinutesInRange,
      r.minutesOutOfRange,
      r.status,
      r.manualLecturerEdit ? 'Yes' : 'No',
    ]);
    // toCsv quotes every cell and neutralises spreadsheet formulas (e.g. a name starting with '=').
    const csvContent = toCsv(headers, rows);

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${archive.fileName}"`);

    const zip = new ZipArchive({ zlib: { level: 9 } });
    zip.on('error', (err) => { console.error('Archive ZIP stream failed:', err.message); res.destroy(); });
    zip.pipe(res);
    zip.append(csvContent, { name: archive.fileName.replace(/\.zip$/i, '.csv') });
    const safeRecords = s.records.map((record) => ({
      id: record.id,
      status: record.status,
      checkInTime: record.checkInTime,
      checkOutTime: record.checkOutTime,
      totalMinutesInRange: record.totalMinutesInRange,
      minutesOutOfRange: record.minutesOutOfRange,
      randomChecksPassed: record.randomChecksPassed,
      manualLecturerEdit: record.manualLecturerEdit,
      student: {
        id: record.student.id,
        studentId: record.student.studentId,
        fullName: record.student.fullName,
      },
    }));
    const started = new Date(s.startedAt);
    const ended = new Date(s.expiresAt);
    zip.append(JSON.stringify({
      archiveFormatVersion: 1,
      timeZone: 'Africa/Lusaka',
      calendarYear: archive.calendarYear,
      class: {
        className: s.class.className,
        courseName: s.class.courseName,
        yearOfStudy: s.class.yearOfStudy,
      },
      startedAt: s.startedAt,
      endedAt: s.expiresAt,
      durationMinutes: Math.max(0, Math.round((ended.getTime() - started.getTime()) / 60000)),
      insights: summarizeAttendanceRecords(s.records, sessionMinutes(s)),
      records: safeRecords,
    }, null, 2), {
      name: 'session-metadata.json',
    });
    await zip.finalize();
  } catch (err) {
    console.error('Archive download failed:', err.message);
    if (!res.headersSent) res.status(500).json({ error: 'Failed to generate the archive ZIP.' });
  }
});

module.exports = router;
