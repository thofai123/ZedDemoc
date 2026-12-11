// Course-level attendance maths shared by the roster, at-risk list, overview and exports.
//
// There is no enrolment list, so a course's roster is every student who has ever
// checked in (or been marked) for it. A student is only counted against sessions held
// from their first appearance onwards, so someone who joins mid-term is not penalised
// for classes before they arrived.

const AT_RISK_THRESHOLD = 75; // percent
const AT_RISK_MIN_SESSIONS = 3; // don't flag anyone until they've had a few chances

function sessionHasEnded(session, now = new Date()) {
  return !session.isActive || new Date(session.expiresAt) <= now;
}

function percent(part, whole) {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}

/**
 * @param sessions  [{ id, startedAt, expiresAt, isActive, records: [{ studentId, status, student? }] }]
 *                  record.studentId is the Student table's id (uuid).
 * @returns { heldSessions, attendanceRate, students: [...] } with students sorted by rate ascending.
 */
function buildRoster(sessions, now = new Date()) {
  const ended = sessions
    .filter((session) => sessionHasEnded(session, now))
    .sort((a, b) => new Date(a.startedAt) - new Date(b.startedAt));

  const byStudent = new Map();
  for (const session of sessions) {
    const started = new Date(session.startedAt).getTime();
    for (const record of session.records || []) {
      let entry = byStudent.get(record.studentId);
      if (!entry) {
        entry = {
          id: record.studentId,
          studentId: record.student?.studentId ?? null,
          fullName: record.student?.fullName ?? null,
          firstSeen: started,
          lastSeen: started,
          recordsBySession: new Map(),
        };
        byStudent.set(record.studentId, entry);
      }
      entry.firstSeen = Math.min(entry.firstSeen, started);
      entry.lastSeen = Math.max(entry.lastSeen, started);
      entry.recordsBySession.set(session.id, record.status);
    }
  }

  let totalAttended = 0;
  let totalHeld = 0;
  const students = [];
  for (const entry of byStudent.values()) {
    const heldForStudent = ended.filter((session) => new Date(session.startedAt).getTime() >= entry.firstSeen);
    let attended = 0;
    let absent = 0;
    let missed = 0;
    for (const session of heldForStudent) {
      const status = entry.recordsBySession.get(session.id);
      if (status === 'ATTENDED') attended += 1;
      else if (status === 'ABSENT') absent += 1;
      else if (!status) missed += 1;
    }
    const held = heldForStudent.length;
    const rate = percent(attended, held);
    totalAttended += attended;
    totalHeld += held;
    students.push({
      id: entry.id,
      studentId: entry.studentId,
      fullName: entry.fullName,
      held,
      attended,
      absent,
      missed,
      rate,
      atRisk: held >= AT_RISK_MIN_SESSIONS && rate !== null && rate < AT_RISK_THRESHOLD,
      lastSeen: new Date(entry.lastSeen).toISOString(),
    });
  }

  students.sort((a, b) => (a.rate ?? 101) - (b.rate ?? 101) || String(a.fullName).localeCompare(String(b.fullName)));

  return {
    heldSessions: ended.length,
    attendanceRate: percent(totalAttended, totalHeld),
    threshold: AT_RISK_THRESHOLD,
    minSessions: AT_RISK_MIN_SESSIONS,
    students,
  };
}

/** One student's session-by-session history within a course (oldest first). */
function buildStudentHistory(sessions, studentDbId, now = new Date()) {
  const sorted = [...sessions].sort((a, b) => new Date(a.startedAt) - new Date(b.startedAt));
  const firstIndex = sorted.findIndex((session) => (session.records || []).some((r) => r.studentId === studentDbId));
  if (firstIndex === -1) return null;
  return sorted.slice(firstIndex).map((session) => {
    const record = (session.records || []).find((r) => r.studentId === studentDbId);
    return {
      sessionId: session.id,
      startedAt: session.startedAt,
      ended: sessionHasEnded(session, now),
      status: record ? record.status : 'NOT_CHECKED_IN',
      checkInTime: record?.checkInTime ?? null,
      checkOutTime: record?.checkOutTime ?? null,
      totalMinutesInRange: record?.totalMinutesInRange ?? 0,
      minutesOutOfRange: record?.minutesOutOfRange ?? 0,
      manualLecturerEdit: Boolean(record?.manualLecturerEdit),
    };
  });
}

// --- CSV -------------------------------------------------------------------

// Spreadsheet apps execute cells starting with these characters as formulas.
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (FORMULA_PREFIX.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(header, rows) {
  // Leading BOM so Excel opens UTF-8 names (e.g. accented letters) correctly.
  return '﻿' + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function zambiaDate(value) {
  if (!value) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lusaka', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(value));
}

function zambiaTime(value) {
  if (!value) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lusaka', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(new Date(value));
}

function safeFilePart(text) {
  return String(text || 'course').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'course';
}

module.exports = {
  AT_RISK_THRESHOLD,
  AT_RISK_MIN_SESSIONS,
  sessionHasEnded,
  buildRoster,
  buildStudentHistory,
  csvCell,
  toCsv,
  zambiaDate,
  zambiaTime,
  safeFilePart,
};
