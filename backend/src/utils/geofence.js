// Allowed attendance ranges a lecturer can choose from (metres). 100m is the default.
const ALLOWED_RADII = [50, 100, 150, 200];
const DEFAULT_RADIUS = 100;

function normalizeRadius(value) {
  const radius = Number(value);
  return ALLOWED_RADII.includes(radius) ? radius : null;
}

module.exports = { ALLOWED_RADII, DEFAULT_RADIUS, normalizeRadius };
