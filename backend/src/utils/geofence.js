// Allowed attendance ranges a lecturer can choose from (metres). 100m is the default.
const ALLOWED_RADII = [50, 100, 150, 200];
const DEFAULT_RADIUS = 100;

function normalizeRadius(value) {
  const radius = Number(value);
  return ALLOWED_RADII.includes(radius) ? radius : null;
}

// Allowed class session lengths (minutes). 120 is the default.
const ALLOWED_DURATIONS = [60, 120, 180];
const DEFAULT_DURATION = 120;

function normalizeDuration(value) {
  const minutes = Number(value);
  return ALLOWED_DURATIONS.includes(minutes) ? minutes : null;
}

module.exports = {
  ALLOWED_RADII, DEFAULT_RADIUS, normalizeRadius,
  ALLOWED_DURATIONS, DEFAULT_DURATION, normalizeDuration,
};
