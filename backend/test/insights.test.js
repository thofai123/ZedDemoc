const test = require('node:test');
const assert = require('node:assert');
const { computeMetrics, pickTopic, buildInsights, plural } = require('../src/utils/insights');

const rec = (status, mins, out = 0) => ({ status, totalMinutesInRange: mins, minutesOutOfRange: out });

test('plural handles one and many', () => {
  assert.strictEqual(plural(1, 'minute'), '1 minute');
  assert.strictEqual(plural(0, 'minute'), '0 minutes');
  assert.strictEqual(plural(2, 'student is', 'students are'), '2 students are');
});

test('live check-ins are not counted as absent', () => {
  const m = computeMetrics([rec('ATTENDING', 5), rec('ABSENT', 1, 20), rec('ATTENDED', 62)], [{ isActive: true }, { isActive: false }]);
  assert.strictEqual(m.inProgress, 1);
  assert.strictEqual(m.finishedCheckIns, 2);
  assert.strictEqual(m.totalAbsent, 1);
  assert.strictEqual(m.attendanceRate, 50);
  assert.strictEqual(m.averageAttendancePerDay, 1);
  assert.strictEqual(m.liveSessions, 1);
});

test('summary for the screenshot case is readable and gives a hint', () => {
  const records = [rec('ABSENT', 1, 20), rec('ABSENT', 1, 20), rec('ABSENT', 1, 20), rec('ABSENT', 1), rec('ABSENT', 1)];
  const sessions = Array.from({ length: 6 }, () => ({ isActive: false }));
  const out = buildInsights(computeMetrics(records, sessions), 'summary');
  assert.match(out.points[1], /5 check-ins: 0 attended, 5 absent — a 0% attendance rate/);
  assert.match(out.points[3], /1 minute on average/);
  assert.ok(out.points.some((p) => /keep ZEDCLASS open/.test(p)));
  const abs = buildInsights(computeMetrics(records, sessions), 'absence');
  assert.ok(abs.points.some((p) => /^2 absences had no long exit/.test(p)));
});

test('topics come from presets or keywords', () => {
  assert.deepStrictEqual(pickTopic('anything', 'absence'), { topic: 'absence', matched: true });
  assert.strictEqual(pickTopic('Who left early?').topic, 'absence');
  assert.strictEqual(pickTopic('how many stayed 60 minutes').topic, 'completion');
  assert.deepStrictEqual(pickTopic('what is the weather'), { topic: 'summary', matched: false });
});

test('empty states', () => {
  assert.strictEqual(buildInsights(computeMetrics([], []), 'summary').title, 'No sessions yet');
  assert.strictEqual(buildInsights(computeMetrics([rec('ATTENDING', 3)], [{ isActive: true }]), 'summary').title, 'Waiting for results');
});
