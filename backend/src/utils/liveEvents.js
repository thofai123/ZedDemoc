// Sends silent attendance alerts to a lecturer: a live pop-up on any open dashboard (Socket.IO)
// and, if Firebase is configured, a silent push notification to their registered devices.
const prisma = require('../config/db');
const { notifyLecturer } = require('./pushNotifications');

let io = null;

function setLiveEventServer(server) {
  io = server;
}

function emitToLecturer(lecturerId, event, payload) {
  io?.to('lecturer:' + lecturerId).emit(event, payload);
}

function announceCheckIn({ lecturerId, ...alert }) {
  const payload = { type: 'checked-in', at: new Date().toISOString(), ...alert };
  emitToLecturer(lecturerId, 'attendance:checked-in', payload);
  notifyLecturer(lecturerId, payload).catch((error) => console.error('Lecturer push alert failed:', error.message));
}

/** Call after a record has just become ATTENDED. `how` is 'confirmed' (student tapped) or 'completed' (stayed the full class). */
async function announceCheckOut(recordId, how) {
  try {
    const record = await prisma.attendanceRecord.findUnique({
      where: { id: recordId },
      select: {
        totalMinutesInRange: true,
        checkOutTime: true,
        student: { select: { studentId: true, fullName: true } },
        session: { select: { id: true, class: { select: { lecturerId: true, courseName: true, className: true } } } },
      },
    });
    if (!record?.session?.class) return;
    const payload = {
      type: 'checked-out',
      how,
      at: (record.checkOutTime || new Date()).toISOString(),
      sessionId: record.session.id,
      courseName: record.session.class.courseName,
      className: record.session.class.className,
      studentId: record.student.studentId,
      studentName: record.student.fullName,
      minutesInRange: record.totalMinutesInRange,
    };
    emitToLecturer(record.session.class.lecturerId, 'attendance:checked-out', payload);
    notifyLecturer(record.session.class.lecturerId, payload).catch((error) => console.error('Lecturer push alert failed:', error.message));
  } catch (error) {
    console.error('Check-out alert failed:', error.message);
  }
}

module.exports = { setLiveEventServer, emitToLecturer, announceCheckIn, announceCheckOut };
