const fs = require('fs');
const path = require('path');
const { ZipArchive } = require('archiver'); // archiver v8 API
const prisma = require('../config/db');
const { ATTENDANCE_PERCENT, DEFAULT_SESSION_MINUTES, requiredMinutes, sessionMinutes } = require('./attendanceRule');

// Haversine formula: exact distance in meters between two GPS coordinates
function calculateDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000; // Earth radius in meters
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Get current year aligned with Zambia (Africa/Lusaka, CAT UTC+2)
function getZambianCalendarYear() {
  const lusakaDate = new Date(
    new Date().toLocaleString('en-US', { timeZone: 'Africa/Lusaka' })
  );
  return lusakaDate.getFullYear();
}

function csvCell(value) {
  return '"' + String(value === null || value === undefined ? '' : value).replace(/"/g, '""') + '"';
}

// fullMinutes = class length; a record may carry its own sessionMinutes when records span sessions.
function summarizeAttendanceRecords(records = [], fullMinutes = DEFAULT_SESSION_MINUTES) {
  const lengthOf = (record) => record.sessionMinutes || fullMinutes;
  const attended = records.filter((record) => record.status === 'ATTENDED');
  const totalMinutesInRange = records.reduce((sum, record) => sum + (record.totalMinutesInRange || 0), 0);
  return {
    totalCheckIns: records.length,
    attended: attended.length,
    attending: records.filter((record) => record.status === 'ATTENDING').length,
    absent: records.filter((record) => record.status === 'ABSENT').length,
    averageMinutesInRange: records.length ? Math.round(totalMinutesInRange / records.length) : 0,
    totalMinutesInRange,
    briefOutOfRangeExits: records.filter((record) => record.minutesOutOfRange > 0 && record.minutesOutOfRange <= 15).length,
    stayedFullClass: attended.filter((record) => record.totalMinutesInRange >= lengthOf(record)).length,
    metRuleLeftEarly: attended.filter((record) => record.totalMinutesInRange >= requiredMinutes(lengthOf(record)) && record.totalMinutesInRange < lengthOf(record)).length,
    belowRule: records.filter((record) => record.status !== 'ATTENDING' && record.totalMinutesInRange < requiredMinutes(lengthOf(record))).length,
    attendancePercentRule: ATTENDANCE_PERCENT,
    manualEdits: records.filter((record) => record.manualLecturerEdit).length,
    randomChecksPassed: records.reduce((sum, record) => sum + (record.randomChecksPassed || 0), 0),
  };
}

// Safely compress session attendance into a daily ZIP archive
async function archiveSessionToZip(sessionId, { force = false } = {}) {
  const session = await prisma.attendanceSession.findUnique({
    where: { id: sessionId },
    include: {
      class: true,
      records: { include: { student: true } },
    },
  });

  if (!session) return null;

  const existing = await prisma.sessionArchive.findUnique({
    where: { sessionId },
  });
  if (existing && !force) return existing;

  const started = new Date(session.startedAt);
  const dayName = started.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'Africa/Lusaka' }).replace(/[^a-zA-Z]/g, '') ||
                  started.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'Africa/Lusaka' });
  const dateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lusaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(started);
  const timeParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lusaka',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(started);
  const timeStr = `${timeParts.find((part) => part.type === 'hour').value}-${timeParts.find((part) => part.type === 'minute').value}`;
  const safeCourse = session.class.courseName.replace(/[^a-zA-Z0-9]/g, '_');
  const fileName = `${dayName}_${dateStr}_${timeStr}_${safeCourse}_ZedDemoc.zip`;
  const archivesDir = path.join(__dirname, '../../archives');
  if (!fs.existsSync(archivesDir)) fs.mkdirSync(archivesDir, { recursive: true });

  const filePath = path.join(archivesDir, fileName);
  const outputFilePath = existing && force ? `${filePath}.tmp-${Date.now()}` : filePath;

  // Build CSV & JSON reports
  const csvHeader = 'Student_ID,Full_Name,Status,Check_In,Check_Out,Minutes_In_Range,Minutes_Out_Of_Range,Random_Checks_Passed,Manual_Edit\n';
  const csvRows = session.records.map((r) => [
    r.student.studentId,
    r.student.fullName,
    r.status,
    r.checkInTime.toISOString(),
    r.checkOutTime ? r.checkOutTime.toISOString() : 'N/A',
    r.totalMinutesInRange,
    r.minutesOutOfRange,
    r.randomChecksPassed,
    r.manualLecturerEdit,
  ].map(csvCell).join(',')).join('\n');

  await new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outputFilePath);
    const archive = new ZipArchive({ zlib: { level: 9 } });

    output.on('close', resolve);
    output.on('error', reject);
    archive.on('error', reject);

    archive.pipe(output);
    archive.append(csvHeader + csvRows, { name: `${dayName}_${dateStr}_${safeCourse}.csv` });
    const end = new Date(session.expiresAt);
    const archiveSession = {
      archiveFormatVersion: 1,
      timeZone: 'Africa/Lusaka',
      calendarYear: session.class.calendarYear,
      class: {
        className: session.class.className,
        courseName: session.class.courseName,
        yearOfStudy: session.class.yearOfStudy,
      },
      startedAt: session.startedAt,
      endedAt: session.expiresAt,
      durationMinutes: Math.max(0, Math.round((end.getTime() - started.getTime()) / 60000)),
      insights: summarizeAttendanceRecords(session.records, sessionMinutes(session)),
      records: session.records.map(({ student, ...record }) => ({
        id: record.id,
        status: record.status,
        checkInTime: record.checkInTime,
        checkOutTime: record.checkOutTime,
        totalMinutesInRange: record.totalMinutesInRange,
        minutesOutOfRange: record.minutesOutOfRange,
        randomChecksPassed: record.randomChecksPassed,
        manualLecturerEdit: record.manualLecturerEdit,
        student: {
          id: student.id,
          studentId: student.studentId,
          fullName: student.fullName,
        },
      })),
    };
    archive.append(JSON.stringify(archiveSession, null, 2), { name: dayName + '_' + dateStr + '_' + safeCourse + '.json' });
    archive.finalize();
  });

  if (existing && force) {
    fs.renameSync(outputFilePath, filePath);
    const updatedArchive = await prisma.sessionArchive.update({
      where: { sessionId },
      data: { fileName, filePath, calendarYear: session.class.calendarYear },
    });
    if (existing.filePath !== filePath && fs.existsSync(existing.filePath)) {
      fs.unlinkSync(existing.filePath);
    }
    return updatedArchive;
  }

  return prisma.sessionArchive.create({
    data: {
      sessionId: session.id,
      lecturerId: session.class.lecturerId,
      fileName,
      filePath,
      calendarYear: session.class.calendarYear,
    },
  });
}

module.exports = {
  calculateDistanceMeters,
  getZambianCalendarYear,
  archiveSessionToZip,
  summarizeAttendanceRecords,
};
