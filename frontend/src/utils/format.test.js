// Run with: npm test (uses Node's built-in test runner; no browser needed)
import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, formatRate, formatZambianDate, formatZambianTime, rateTone, zambiaDateKey } from './format.js';
import { formatCountdown } from '../api.js';

test('zambiaDateKey uses Lusaka time, not UTC', () => {
  // 23:30 UTC on 10 Dec is 01:30 on 11 Dec in Lusaka (UTC+2)
  assert.equal(zambiaDateKey('2026-12-10T23:30:00Z'), '2026-12-11');
  assert.equal(zambiaDateKey(new Date('2026-12-10T08:00:00Z')), '2026-12-10');
});

test('date helpers never throw on bad input (the cause of the blank dashboard)', () => {
  for (const bad of [null, undefined, '', 'not a date', NaN]) {
    assert.equal(zambiaDateKey(bad), bad === undefined ? zambiaDateKey(new Date()) : '');
    assert.equal(formatZambianDate(bad), '—');
    assert.equal(formatZambianTime(bad), '—');
  }
});

test('formatZambianTime is 24-hour Lusaka time', () => {
  assert.equal(formatZambianTime('2026-12-10T06:05:00Z'), '08:05');
});

test('rateTone thresholds', () => {
  assert.equal(rateTone(null), 'none');
  assert.equal(rateTone(90), 'good');
  assert.equal(rateTone(85), 'good');
  assert.equal(rateTone(80), 'fair');
  assert.equal(rateTone(75), 'fair');
  assert.equal(rateTone(74), 'low');
  assert.equal(formatRate(null), '—');
  assert.equal(formatRate(82), '82%');
});

test('escapeHtml blocks markup in printed reports', () => {
  assert.equal(escapeHtml('<img src=x onerror="a()">'), '&lt;img src=x onerror=&quot;a()&quot;&gt;');
  assert.equal(escapeHtml(null), '');
});

test('formatCountdown pads hours, minutes and seconds', () => {
  assert.equal(formatCountdown(0), '00:00:00');
  assert.equal(formatCountdown(3 * 3600 + 5 * 60 + 9), '03:05:09');
});
