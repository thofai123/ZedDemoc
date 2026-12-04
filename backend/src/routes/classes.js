const express = require('express');
const prisma = require('../config/db');
const { authenticateLecturer } = require('../middleware/auth');
const { getZambianCalendarYear, summarizeAttendanceRecords } = require('../utils/helpers');

const router = express.Router();

function normalizeClassInput(body) {
  const className = typeof body.className === 'string' ? body.className.trim() : '';
  const courseName = typeof body.courseName === 'string' ? body.courseName.trim() : '';
  const yearOfStudy = Number(body.yearOfStudy);
  if (!className || !courseName || className.length > 100 || courseName.length > 120 ||
      !Number.isInteger(yearOfStudy) || yearOfStudy < 1 || yearOfStudy > 5) {
    return null;
  }
  return { className, yearOfStudy, courseName };
}

// GET /api/classes
router.get('/', authenticateLecturer, async (req, res) => {
  try {
    const classes = await prisma.class.findMany({
      where: { lecturerId: req.lecturer.id },
      include: {
        _count: { select: { sessions: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    res.json({ classes, remainingSlots: Math.max(0, 5 - classes.length) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load classes.' });
  }
});


// GET /api/classes/overview?days=7
// Lecturer-scoped totals and daily series for the dashboard.
router.get('/overview', authenticateLecturer, async (req, res) => {
  try {
    const requestedDays = Number.parseInt(req.query.days, 10);
    const days = Number.isFinite(requestedDays)
      ? Math.min(365, Math.max(1, requestedDays))
      : 7;
    const now = new Date();
    const since = new Date(now.getTime() - (days - 1) * 24 * 60 * 60 * 1000);

    const [classes, sessions] = await Promise.all([
      prisma.class.findMany({
        where: { lecturerId: req.lecturer.id },
        include: { _count: { select: { sessions: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.attendanceSession.findMany({
        where: {
          class: { lecturerId: req.lecturer.id },
          startedAt: { gte: since },
        },
        include: {
          records: {
            select: {
              status: true,
              totalMinutesInRange: true,
              minutesOutOfRange: true,
              randomChecksPassed: true,
              manualLecturerEdit: true,
            },
          },
        },
        orderBy: { startedAt: 'asc' },
      }),
    ]);

    const dateKey = (value) => new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lusaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(value));

    const dayLabel = (value) => new Intl.DateTimeFormat('en-ZM', {
      timeZone: 'Africa/Lusaka',
      weekday: 'short',
    }).format(new Date(value));

    const byDay = new Map();
    for (let offset = days - 1; offset >= 0; offset -= 1) {
      const date = new Date(now.getTime() - offset * 24 * 60 * 60 * 1000);
      const key = dateKey(date);
      byDay.set(key, { date: key, label: dayLabel(date), sessions: 0, checkIns: 0, attended: 0 });
    }

    const records = sessions.flatMap((session) => {
      const day = byDay.get(dateKey(session.startedAt));
      if (day) {
        day.sessions += 1;
        day.checkIns += session.records.length;
        day.attended += session.records.filter((record) => record.status === 'ATTENDED').length;
      }
      return session.records;
    });

    const attended = records.filter((record) => record.status === 'ATTENDED');
    const absent = records.filter((record) => record.status === 'ABSENT');
    const attending = records.filter((record) => record.status === 'ATTENDING');
    const totalMinutesInRange = records.reduce(
      (sum, record) => sum + (record.totalMinutesInRange || 0),
      0
    );
    const average = (total, count) => count ? Math.round((total / count) * 10) / 10 : 0;

    res.json({
      rangeDays: days,
      generatedAt: now.toISOString(),
      classes,
      summary: {
        courseCount: classes.length,
        availableCourseSlots: Math.max(0, 5 - classes.length),
        sessionsHeld: sessions.length,
        totalCheckIns: records.length,
        attended: attended.length,
        absent: absent.length,
        currentlyAttending: attending.length,
        averageCheckInsPerSession: average(records.length, sessions.length),
        averageMinutesInRange: average(totalMinutesInRange, records.length),
        totalMinutesInRange,
        leftOver15Minutes: records.filter(
          (record) => record.status === 'ABSENT' && record.minutesOutOfRange > 15
        ).length,
        briefOutOfRangeExits: records.filter(
          (record) => record.minutesOutOfRange > 0 && record.minutesOutOfRange <= 15
        ).length,
        completed50To59Minutes: attended.filter(
          (record) => record.totalMinutesInRange >= 50 && record.totalMinutesInRange < 60
        ).length,
        completed60Minutes: attended.filter(
          (record) => record.totalMinutesInRange >= 60
        ).length,
        manualEdits: records.filter((record) => record.manualLecturerEdit).length,
        randomChecksPassed: records.reduce(
          (sum, record) => sum + (record.randomChecksPassed || 0),
          0
        ),
      },
      attendanceByDay: Array.from(byDay.values()),
    });
  } catch (err) {
    console.error('Dashboard overview error:', err.message);
    res.status(500).json({ error: 'Failed to load dashboard overview.' });
  }
});

// GET /api/classes/:id/metrics (Full historical lectures & attendance metrics per day)
router.get('/:id/metrics', authenticateLecturer, async (req, res) => {
  try {
    const targetClass = await prisma.class.findFirst({
      where: { id: req.params.id, lecturerId: req.lecturer.id },
      include: {
        sessions: {
          orderBy: { startedAt: 'desc' },
          include: {
            records: {
              include: {
                student: { select: { id: true, studentId: true, fullName: true } },
              },
              orderBy: { checkInTime: 'asc' },
            },
          },
        },
      },
    });

    if (!targetClass) {
      return res.status(404).json({ error: 'Class not found or unauthorized.' });
    }

    const now = new Date();
    let totalAttendedAcrossAll = 0;
    let totalRecordsAcrossAll = 0;
    let totalDurationMins = 0;

    const sessions = targetClass.sessions.map((s) => {
      const start = new Date(s.startedAt);
      const rawEnd = new Date(s.expiresAt);
      const effectiveEnd = !s.isActive || rawEnd < now ? rawEnd : now;
      const durationMinutes = Math.max(0, Math.round((effectiveEnd - start) / 60000));

      const attendedCount = s.records.filter((r) => r.status === 'ATTENDED').length;
      const attendingCount = s.records.filter((r) => r.status === 'ATTENDING').length;
      const absentCount = s.records.filter((r) => r.status === 'ABSENT').length;
      const avgMinutesInRange =
        s.records.length > 0
          ? Math.round(
              s.records.reduce((sum, r) => sum + (r.totalMinutesInRange || 0), 0) / s.records.length
            )
          : 0;

      totalAttendedAcrossAll += attendedCount;
      totalRecordsAcrossAll += s.records.length;
      totalDurationMins += durationMinutes;

      return {
        id: s.id,
        dateLabel: start.toLocaleDateString('en-ZM', {
          timeZone: 'Africa/Lusaka',
          weekday: 'short',
          year: 'numeric',
          month: 'short',
          day: 'numeric',
        }),
        attendanceInsights: summarizeAttendanceRecords(s.records),
        startedAt: s.startedAt,
        endedAt: !s.isActive || rawEnd < now ? s.expiresAt : null,
        isActive: s.isActive && rawEnd > now,
        durationMinutes,
        totalStudents: s.records.length,
        attendedCount,
        attendingCount,
        absentCount,
        avgMinutesInRange,
        records: s.records,
      };
    });

    const courseAttendanceInsights = summarizeAttendanceRecords(targetClass.sessions.flatMap((session) => session.records));

    res.json({
      classInfo: {
        id: targetClass.id,
        className: targetClass.className,
        courseName: targetClass.courseName,
        yearOfStudy: targetClass.yearOfStudy,
        calendarYear: targetClass.calendarYear,
      },
      summary: {
        totalLectures: sessions.length,
        totalCheckIns: totalRecordsAcrossAll,
        totalCompletedAttendance: totalAttendedAcrossAll,
        avgLectureDurationMins:
          sessions.length > 0 ? Math.round(totalDurationMins / sessions.length) : 0,
      },
      attendanceInsights: courseAttendanceInsights,
      sessions,
    });
  } catch (err) {
    res.status(500).json({ error: `Failed to load class metrics: ${err.message}` });
  }
});

// POST /api/classes (Enforces Max 5 Classes)
router.post('/', authenticateLecturer, async (req, res) => {
  try {
    const data = normalizeClassInput(req.body);
    if (!data) {
      return res.status(400).json({
        error: 'Enter a class name (max 100 characters), course name (max 120 characters), and a study year from 1 to 5.',
      });
    }

    const count = await prisma.class.count({ where: { lecturerId: req.lecturer.id } });
    if (count >= 5) {
      return res.status(403).json({
        error: 'Maximum limit reached: A lecturer can register at most 5 classes.',
      });
    }

    const newClass = await prisma.class.create({
      data: {
        lecturerId: req.lecturer.id,
        ...data,
        calendarYear: getZambianCalendarYear(),
      },
    });

    res.status(201).json({
      class: newClass,
      totalClasses: count + 1,
      remainingSlots: 5 - (count + 1),
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to register class.', details: err.message });
  }
});

// Update course details without changing attendance history.
router.put('/:id', authenticateLecturer, async (req, res) => {
  try {
    const data = normalizeClassInput(req.body);
    if (!data) {
      return res.status(400).json({
        error: 'Enter a class name (max 100 characters), course name (max 120 characters), and a study year from 1 to 5.',
      });
    }

    const existingClass = await prisma.class.findFirst({
      where: { id: req.params.id, lecturerId: req.lecturer.id },
      select: { id: true },
    });
    if (!existingClass) {
      return res.status(404).json({ error: 'Course not found.' });
    }

    const activeSession = await prisma.attendanceSession.findFirst({
      where: { classId: existingClass.id, isActive: true, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    if (activeSession) {
      return res.status(409).json({ error: 'End or cancel the active class session before editing this course.' });
    }

    const updatedClass = await prisma.class.update({
      where: { id: existingClass.id },
      data,
    });
    res.json({ class: updatedClass });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update course.', details: err.message });
  }
});
module.exports = router;
