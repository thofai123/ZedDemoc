const express = require('express');
const crypto = require('crypto');
const QRCode = require('qrcode');
const archiver = require('archiver');
const prisma = require('../config/db');
const { authenticateLecturer } = require('../middleware/auth');
const { archiveSessionToZip } = require('../utils/helpers');
const { finalizeSessionRecords } = require('../utils/finalize');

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
  return prisma.attendanceRecord.upsert({
    where: { sessionId_studentId: { sessionId, studentId: student.id } },
    update: {
      status: mark.status,
      manualLecturerEdit: true,
      totalMinutesInRange: mark.status === 'ATTENDED' ? 60 : 0,
      checkOutTime: mark.status === 'ATTENDED' ? markedAt : null,
    },
    create: {
      sessionId,
      studentId: student.id,
      status: mark.status,
      totalMinutesInRange: mark.status === 'ATTENDED' ? 60 : 0,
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

router.post('/start', authenticateLecturer, async (req, res) => {
  try {
    const { classId, centerLat, centerLng, clientOrigin } = req.body;
    if (!classId || centerLat === undefined || centerLng === undefined) {
      return res.status(400).json({ error: 'classId, centerLat, and centerLng are required.' });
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

    const sessionToken = crypto.randomBytes(16).toString('hex');
    const cleanOrigin =
      clientOrigin && !clientOrigin.includes('localhost')
        ? clientOrigin
        : 'https://zeddemoc-backend-production.up.railway.app';
    const fallbackUrl = `${cleanOrigin}/student?token=${sessionToken}`;
    const qrCodeData = await QRCode.toDataURL(fallbackUrl, { width: 320, margin: 2 });

    const startedAt = now;
    const expiresAt = new Date(startedAt.getTime() + 120 * 60 * 1000);

    const session = await prisma.attendanceSession.create({
      data: {
        classId,
        sessionToken,
        qrCodeData,
        fallbackUrl,
        centerLat: Number(centerLat),
        centerLng: Number(centerLng),
        radiusMeters: 100,
        startedAt,
        expiresAt,
        isActive: true,
      },
      include: { class: true },
    });

    res.status(201).json({ session });
  } catch (err) {
    res.status(500).json({ error: 'Failed to start attendance session.', details: err.message });
  }
});

router.get('/:id/live', authenticateLecturer, async (req, res) => {
  try {
    const session = await prisma.attendanceSession.findUnique({
      where: { id: req.params.id },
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
    res.status(500).json({ error: 'Failed to save manual attendance record.', details: err.message });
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
    res.status(500).json({ error: 'Failed to sync manual attendance changes.', details: err.message });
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
    res.status(500).json({ error: 'Failed to cancel class session.', details: err.message });
  }
});

router.post('/:id/end', authenticateLecturer, async (req, res) => {
  try {
    const endTime = new Date();
    await finalizeSessionRecords(req.params.id, endTime);
    await prisma.attendanceSession.update({
      where: { id: req.params.id },
      data: { isActive: false, expiresAt: endTime },
    });
    const archive = await archiveSessionToZip(req.params.id);
    res.json({ message: 'Session ended, records finalized, and compressed into daily archive.', archive });
  } catch (err) {
    res.status(500).json({ error: 'Failed to close and archive session.', details: err.message });
  }
});

router.get('/archives/list', authenticateLecturer, async (req, res) => {
  try {
    const archives = await prisma.sessionArchive.findMany({
      where: { lecturerId: req.lecturer.id },
      include: { session: { include: { class: true } } },
      orderBy: { createdAt: 'desc' },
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
      `"${r.student.fullName.replace(/"/g, '""')}"`,
      new Date(r.checkInTime).toISOString(),
      r.checkOutTime ? new Date(r.checkOutTime).toISOString() : '',
      r.totalMinutesInRange,
      r.minutesOutOfRange,
      r.status,
      r.manualLecturerEdit ? 'Yes' : 'No',
    ]);
    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${archive.fileName}"`);

    const zip = archiver('zip', { zlib: { level: 9 } });
    zip.on('error', (err) => res.status(500).end(err.message));
    zip.pipe(res);
    zip.append(csvContent, { name: archive.fileName.replace(/\.zip$/i, '.csv') });
    zip.append(JSON.stringify({ class: s.class, startedAt: s.startedAt, expiresAt: s.expiresAt, records: s.records }, null, 2), {
      name: 'session-metadata.json',
    });
    await zip.finalize();
  } catch (err) {
    res.status(500).json({ error: `Failed to generate archive ZIP: ${err.message}` });
  }
});

module.exports = router;
