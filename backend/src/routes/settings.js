const express = require('express');
const prisma = require('../config/db');
const { authenticateLecturer } = require('../middleware/auth');
const { ALLOWED_RADII, DEFAULT_RADIUS, normalizeRadius } = require('../utils/geofence');

const router = express.Router();

function settingsPayload(lecturer) {
  return {
    geofenceRadiusMeters: lecturer.geofenceRadiusMeters,
    allowedRadii: ALLOWED_RADII,
    defaultRadius: DEFAULT_RADIUS,
  };
}

router.get('/', authenticateLecturer, async (req, res) => {
  try {
    const lecturer = await prisma.lecturer.findUnique({
      where: { id: req.lecturer.id },
      select: { geofenceRadiusMeters: true },
    });
    if (!lecturer) return res.status(404).json({ error: 'Lecturer account not found.' });
    res.json(settingsPayload(lecturer));
  } catch (err) {
    console.error('Load settings error:', err.message);
    res.status(500).json({ error: 'Failed to load settings.' });
  }
});

router.patch('/', authenticateLecturer, async (req, res) => {
  try {
    const radius = normalizeRadius(req.body?.geofenceRadiusMeters);
    if (radius === null) {
      return res.status(400).json({ error: `Attendance range must be one of: ${ALLOWED_RADII.join(', ')} metres.` });
    }
    const lecturer = await prisma.lecturer.update({
      where: { id: req.lecturer.id },
      data: { geofenceRadiusMeters: radius },
      select: { geofenceRadiusMeters: true },
    });
    res.json({ ...settingsPayload(lecturer), message: `Attendance range set to ${radius}m. It applies to the next class you start.` });
  } catch (err) {
    console.error('Save settings error:', err.message);
    res.status(500).json({ error: 'Failed to save settings.' });
  }
});

module.exports = router;
