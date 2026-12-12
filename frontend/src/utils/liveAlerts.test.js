import test from 'node:test';
import assert from 'node:assert';
import { describeAlert } from './liveAlerts.js';

test('check-in pop-up names the student, ID, course and Zambia time', () => {
  const a = describeAlert({ type: 'checked-in', studentName: 'Alice Banda', studentId: '2021001', courseName: 'Computer Science', at: '2026-12-12T07:42:00Z' });
  assert.strictEqual(a.tone, 'in');
  assert.strictEqual(a.title, 'Alice Banda checked in');
  assert.strictEqual(a.detail, '2021001 · Computer Science · 09:42');
});

test('older check-in events without a type still read as check-ins', () => {
  const a = describeAlert({ studentName: 'Bo', courseName: 'Maths', checkInTime: '2026-12-12T06:00:00Z' });
  assert.strictEqual(a.title, 'Bo checked in');
});

test('check-out pop-ups show minutes and whether the full class was completed', () => {
  const out = describeAlert({ type: 'checked-out', how: 'confirmed', studentName: 'Alice Banda', courseName: 'Computer Science', minutesInRange: 96, at: '2026-12-12T09:20:00Z' });
  assert.strictEqual(out.tone, 'out');
  assert.strictEqual(out.title, 'Alice Banda clocked out');
  assert.strictEqual(out.detail, '96 min in class · Computer Science · 11:20');
  assert.strictEqual(describeAlert({ type: 'checked-out', how: 'completed', studentName: 'Alice Banda' }).title, 'Alice Banda stayed the whole class');
});
