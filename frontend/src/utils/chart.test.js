import test from 'node:test';
import assert from 'node:assert';
import { bucketChartDays, niceMax } from './chart.js';

function days(count, start = '2026-01-01') {
  const base = Date.parse(start + 'T12:00:00Z');
  return Array.from({ length: count }, (_, i) => ({
    date: new Date(base + i * 86400000).toISOString().slice(0, 10), checkIns: i % 3, attended: i % 3 ? 1 : 0, sessions: i % 3 ? 1 : 0,
  }));
}

test('7 days stay daily with weekday labels on every bar', () => {
  const bars = bucketChartDays(days(7, '2026-12-05'));
  assert.strictEqual(bars.length, 7);
  assert.deepStrictEqual(bars.map((b) => b.label), ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
  assert.ok(bars.every((b) => b.showLabel));
});

test('90 days become 13 weekly bars and keep every check-in', () => {
  const input = days(90);
  const bars = bucketChartDays(input);
  assert.strictEqual(bars.length, 13);
  assert.strictEqual(bars.reduce((s, b) => s + b.checkIns, 0), input.reduce((s, d) => s + d.checkIns, 0));
  assert.match(bars[0].title, /^Week of 1 Jan – 7 Jan$/);
});

test('a year becomes monthly bars and the newest bar is labelled', () => {
  const bars = bucketChartDays(days(365, '2025-12-12'));
  assert.strictEqual(bars.length, 13);
  assert.strictEqual(bars[0].label, "Dec '25");
  assert.strictEqual(bars[1].label, 'Jan');
  assert.strictEqual(bars.at(-1).label, 'Dec');
  assert.ok(bars.at(-1).showLabel);
});

test('30 days are daily but only about 7 labels', () => {
  const bars = bucketChartDays(days(30));
  assert.strictEqual(bars.length, 30);
  const labelled = bars.filter((b) => b.showLabel).length;
  assert.ok(labelled >= 6 && labelled <= 8, String(labelled));
});

test('axis maximum is a round number', () => {
  assert.strictEqual(niceMax(0), 1);
  assert.strictEqual(niceMax(3), 3);
  assert.strictEqual(niceMax(5), 6);
  assert.strictEqual(niceMax(37), 40);
  assert.strictEqual(niceMax(180), 200);
});
