// One place for the attendance rule: a student is marked attended after spending
// ATTENDANCE_PERCENT of the class length inside the geofence (plus 2 passed location checks).
const ATTENDANCE_PERCENT = 80;
const DEFAULT_SESSION_MINUTES = 60;
const REQUIRED_RANDOM_CHECKS = 2;

function sessionMinutes(session) {
  const start = new Date(session?.startedAt).getTime();
  const end = new Date(session?.expiresAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return DEFAULT_SESSION_MINUTES;
  return Math.max(1, Math.round((end - start) / 60000));
}

function requiredMinutes(sessionOrMinutes) {
  const length = typeof sessionOrMinutes === 'number' ? sessionOrMinutes : sessionMinutes(sessionOrMinutes);
  return Math.ceil((length * ATTENDANCE_PERCENT) / 100);
}

module.exports = { ATTENDANCE_PERCENT, DEFAULT_SESSION_MINUTES, REQUIRED_RANDOM_CHECKS, sessionMinutes, requiredMinutes };
