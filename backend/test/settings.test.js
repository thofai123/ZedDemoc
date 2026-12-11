const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ALLOWED_RADII, normalizeRadius, ALLOWED_DURATIONS, DEFAULT_DURATION, normalizeDuration,
} = require('../src/utils/geofence');

test('attendance range accepts only the four allowed values', () => {
  for (const r of ALLOWED_RADII) assert.equal(normalizeRadius(r), r);
  assert.equal(normalizeRadius('150'), 150);
  for (const bad of [0, 75, 1000, -100, 'abc', null, undefined, 100.5]) assert.equal(normalizeRadius(bad), null);
});

test('class duration accepts only 60, 120 or 180 minutes', () => {
  assert.deepEqual(ALLOWED_DURATIONS, [60, 120, 180]);
  assert.equal(DEFAULT_DURATION, 120);
  assert.equal(normalizeDuration('180'), 180);
  for (const bad of [0, 30, 90, 240, 'two hours', null]) assert.equal(normalizeDuration(bad), null);
});
