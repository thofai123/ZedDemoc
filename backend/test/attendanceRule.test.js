const test = require('node:test');
const assert = require('node:assert');
const { requiredMinutes, sessionMinutes } = require('../src/utils/attendanceRule');
const { summarizeAttendanceRecords } = require('../src/utils/helpers');
const { computeMetrics, buildInsights } = require('../src/utils/insights');

const session = (mins) => ({ startedAt: '2026-12-11T08:00:00Z', expiresAt: new Date(Date.parse('2026-12-11T08:00:00Z') + mins * 60000).toISOString() });

test('80% of each allowed class length', () => {
  assert.strictEqual(requiredMinutes(session(60)), 48);
  assert.strictEqual(requiredMinutes(session(120)), 96);
  assert.strictEqual(requiredMinutes(session(180)), 144);
  assert.strictEqual(requiredMinutes(120), 96);
});

test('broken session times fall back to 60 minutes', () => {
  assert.strictEqual(sessionMinutes({}), 60);
  assert.strictEqual(sessionMinutes({ startedAt: '2026-12-11T09:00:00Z', expiresAt: '2026-12-11T08:00:00Z' }), 60);
});

test('summary buckets follow each class length', () => {
  const r = (status, mins) => ({ status, totalMinutesInRange: mins, minutesOutOfRange: 0 });
  const out = summarizeAttendanceRecords([r('ATTENDED', 120), r('ATTENDED', 100), r('ABSENT', 60)], 120);
  assert.strictEqual(out.stayedFullClass, 1);
  assert.strictEqual(out.metRuleLeftEarly, 1);
  assert.strictEqual(out.belowRule, 1);
});

test('insights time-in-class topic uses the 80% wording', () => {
  const m = computeMetrics([{ status: 'ATTENDED', totalMinutesInRange: 50, minutesOutOfRange: 0, sessionMinutes: 60 }], [{ isActive: false }]);
  const out = buildInsights(m, 'completion');
  assert.match(out.points[1], /Reached 80% of the class, then left .*: 1 student\./);
  assert.match(out.points[4], /48 of 60 minutes/);
});
