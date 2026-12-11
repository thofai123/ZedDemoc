const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildRoster, buildStudentHistory, csvCell, toCsv, safeFilePart, sessionHasEnded,
} = require('../src/utils/attendanceStats');

const day = (n, hour = 7) => new Date(Date.UTC(2026, 10, n, hour)).toISOString();
const NOW = new Date(Date.UTC(2026, 11, 1));

// statuses: one entry per student; null = did not check in
function session(id, n, statuses, { active = false } = {}) {
  return {
    id,
    startedAt: day(n),
    expiresAt: active ? new Date(NOW.getTime() + 3600e3).toISOString() : day(n, 9),
    isActive: active,
    records: statuses
      .map((status, i) => status && { studentId: `s${i + 1}`, status, student: { studentId: `ID${i + 1}`, fullName: `Student ${i + 1}` } })
      .filter(Boolean),
  };
}

test('counts each student only from their first session onwards', () => {
  const roster = buildRoster([
    session('a', 1, ['ATTENDED', null]),
    session('b', 2, ['ATTENDED', 'ATTENDED']),
    session('c', 3, ['ABSENT', 'ATTENDED']),
  ], NOW);
  const s1 = roster.students.find((s) => s.id === 's1');
  const s2 = roster.students.find((s) => s.id === 's2');
  assert.equal(roster.heldSessions, 3);
  assert.deepEqual([s1.held, s1.attended, s1.absent, s1.missed, s1.rate], [3, 2, 1, 0, 67]);
  assert.deepEqual([s2.held, s2.attended, s2.rate], [2, 2, 100]); // joined at session b
  assert.equal(roster.attendanceRate, 80); // 4 attended / 5 held
});

test('missed sessions (no check-in) lower the rate and flag at-risk after 3 sessions', () => {
  const roster = buildRoster([
    session('a', 1, ['ATTENDED']),
    session('b', 2, [null]),
    session('c', 3, [null]),
  ], NOW);
  const [s1] = roster.students;
  assert.equal(s1.missed, 2);
  assert.equal(s1.rate, 33);
  assert.equal(s1.atRisk, true);
});

test('not flagged before the minimum number of sessions', () => {
  const roster = buildRoster([session('a', 1, ['ABSENT']), session('b', 2, ['ABSENT'])], NOW);
  assert.equal(roster.students[0].rate, 0);
  assert.equal(roster.students[0].atRisk, false);
});

test('exactly 75% is not at risk', () => {
  const roster = buildRoster(['ATTENDED', 'ATTENDED', 'ATTENDED', 'ABSENT'].map((st, i) => session(`x${i}`, i + 1, [st])), NOW);
  assert.equal(roster.students[0].rate, 75);
  assert.equal(roster.students[0].atRisk, false);
});

test('a live session is not counted as held', () => {
  const roster = buildRoster([session('a', 1, ['ATTENDED']), session('live', 30, ['ATTENDING'], { active: true })], NOW);
  assert.equal(roster.heldSessions, 1);
  assert.equal(roster.students[0].rate, 100);
});

test('empty course has no rate', () => {
  const roster = buildRoster([], NOW);
  assert.equal(roster.attendanceRate, null);
  assert.deepEqual(roster.students, []);
});

test('students are sorted lowest attendance first', () => {
  const roster = buildRoster([
    session('a', 1, ['ATTENDED', 'ABSENT']),
    session('b', 2, ['ATTENDED', 'ATTENDED']),
  ], NOW);
  assert.deepEqual(roster.students.map((s) => s.id), ['s2', 's1']);
});

test('history starts at first appearance and marks missed sessions', () => {
  const sessions = [
    session('a', 1, ['ATTENDED', null]),
    session('b', 2, [null, 'ATTENDED']),
    session('c', 3, [null, null]),
  ];
  const history = buildStudentHistory(sessions, 's2', NOW);
  assert.deepEqual(history.map((h) => [h.sessionId, h.status]), [['b', 'ATTENDED'], ['c', 'NOT_CHECKED_IN']]);
  assert.equal(buildStudentHistory(sessions, 'nobody', NOW), null);
});

test('sessionHasEnded handles inactive and expired sessions', () => {
  assert.equal(sessionHasEnded({ isActive: false, expiresAt: day(30) }, NOW), true);
  assert.equal(sessionHasEnded({ isActive: true, expiresAt: day(1) }, NOW), true);
  assert.equal(sessionHasEnded({ isActive: true, expiresAt: new Date(NOW.getTime() + 1000).toISOString() }, NOW), false);
});

test('CSV cells are quoted and spreadsheet formulas neutralised', () => {
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell('+1'), "'+1");
  assert.equal(csvCell('-5'), "'-5");
  assert.equal(csvCell('@cmd'), "'@cmd");
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(0), '0');
});

test('toCsv adds a BOM and CRLF line endings', () => {
  assert.equal(toCsv(['a', 'b'], [[1, 2]]), '﻿a,b\r\n1,2\r\n');
});

test('safeFilePart keeps file names simple', () => {
  assert.equal(safeFilePart('Maths, "Applied" 101'), 'Maths_Applied_101');
  assert.equal(safeFilePart('***'), 'course');
});
