const express = require('express');
const prisma = require('../config/db');
const { authenticateLecturer } = require('../middleware/auth');
const {
  ALLOWED_RADII, DEFAULT_RADIUS, normalizeRadius,
  ALLOWED_DURATIONS, DEFAULT_DURATION, normalizeDuration,
} = require('../utils/geofence');

const router = express.Router();
const SETTINGS_SELECT = { geofenceRadiusMeters: true, sessionDurationMinutes: true };

function settingsPayload(lecturer) {
  return {
    geofenceRadiusMeters: lecturer.geofenceRadiusMeters,
    allowedRadii: ALLOWED_RADII,
    defaultRadius: DEFAULT_RADIUS,
    sessionDurationMinutes: lecturer.sessionDurationMinutes,
    allowedDurations: ALLOWED_DURATIONS,
    defaultDuration: DEFAULT_DURATION,
  };
}

router.get('/', authenticateLecturer, async (req, res) => {
  try {
    const lecturer = await prisma.lecturer.findUnique({
      where: { id: req.lecturer.id },
      select: SETTINGS_SELECT,
    });
    if (!lecturer) return res.status(404).json({ error: 'Lecturer account not found.' });
    res.json(settingsPayload(lecturer));
  } catch (err) {
    console.error('Load settings error:', err.message);
    res.status(500).json({ error: 'Failed to load settings.' });
  }
});

// Accepts either or both fields, so each Settings card can save on its own.
router.patch('/', authenticateLecturer, async (req, res) => {
  try {
    const body = req.body || {};
    const data = {};
    const messages = [];

    if (body.geofenceRadiusMeters !== undefined) {
      const radius = normalizeRadius(body.geofenceRadiusMeters);
      if (radius === null) {
        return res.status(400).json({ error: `Attendance range must be one of: ${ALLOWED_RADII.join(', ')} metres.` });
      }
      data.geofenceRadiusMeters = radius;
      messages.push(`Attendance range set to ${radius}m.`);
    }

    if (body.sessionDurationMinutes !== undefined) {
      const minutes = normalizeDuration(body.sessionDurationMinutes);
      if (minutes === null) {
        return res.status(400).json({ error: `Class duration must be one of: ${ALLOWED_DURATIONS.join(', ')} minutes.` });
      }
      data.sessionDurationMinutes = minutes;
      messages.push(`Class duration set to ${minutes} minutes.`);
    }

    if (!messages.length) return res.status(400).json({ error: 'Nothing to update.' });

    const lecturer = await prisma.lecturer.update({
      where: { id: req.lecturer.id },
      data,
      select: SETTINGS_SELECT,
    });
    res.json({ ...settingsPayload(lecturer), message: `${messages.join(' ')} It applies to the next class you start.` });
  } catch (err) {
    console.error('Save settings error:', err.message);
    res.status(500).json({ error: 'Failed to save settings.' });
  }
});

module.exports = router;
