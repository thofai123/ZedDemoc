const prisma = require('../config/db');

let firebaseAdmin;

function getFirebaseAdmin() {
  const encodedServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!encodedServiceAccount) return null;
  if (firebaseAdmin) return firebaseAdmin;

  const admin = require('firebase-admin');
  const serviceAccount = JSON.parse(encodedServiceAccount);
  const app = admin.apps.length
    ? admin.app()
    : admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  firebaseAdmin = { admin, app };
  return firebaseAdmin;
}

function describe(alert) {
  const who = alert.studentName || 'A student';
  if (alert.type === 'checked-out') {
    return {
      title: alert.how === 'completed' ? 'Stayed the whole class' : 'Student clocked out',
      body: `${who} clocked out of ${alert.courseName}` + (alert.minutesInRange ? ` after ${alert.minutesInRange} min.` : '.'),
    };
  }
  return { title: 'Student checked in', body: `${who} checked in to ${alert.courseName}.` };
}

// Alerts are always silent: no sound and no vibration, just a visible notification.
async function notifyLecturer(lecturerId, alert) {
  const initialized = getFirebaseAdmin();
  if (!initialized) return { sent: 0, reason: 'FCM is not configured.' };

  const devices = await prisma.lecturerPushDevice.findMany({
    where: { lecturerId },
    select: { token: true },
  });
  if (!devices.length) return { sent: 0, reason: 'No registered push devices.' };

  const invalidTokens = [];
  let sent = 0;
  for (let index = 0; index < devices.length; index += 500) {
    const batch = devices.slice(index, index + 500);
    const result = await initialized.admin.messaging().sendEachForMulticast({
      tokens: batch.map((device) => device.token),
      notification: describe(alert),
      data: {
        type: 'attendance:' + alert.type,
        sessionId: String(alert.sessionId || ''),
        courseName: String(alert.courseName || ''),
        className: String(alert.className || ''),
      },
      android: {
        priority: 'high',
        notification: { channelId: 'zedclass-silent', defaultSound: false, defaultVibrateTimings: false, vibrateTimingsMillis: [] },
      },
      webpush: { notification: { silent: true, renotify: false, tag: 'zedclass-' + alert.type + '-' + alert.sessionId + '-' + alert.studentId } },
    });

    result.responses.forEach((response, responseIndex) => {
      if (response.success) sent += 1;
      else if ([
        'messaging/registration-token-not-registered',
        'messaging/invalid-registration-token',
      ].includes(response.error?.code)) {
        invalidTokens.push(batch[responseIndex].token);
      }
    });
  }

  if (invalidTokens.length) {
    await prisma.lecturerPushDevice.deleteMany({
      where: { lecturerId, token: { in: invalidTokens } },
    });
  }
  return { sent };
}

module.exports = { notifyLecturer, describe };