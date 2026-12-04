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

async function notifyLecturerCheckIn(lecturerId, checkIn) {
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
      notification: {
        title: 'New student check-in',
        body: 'A student checked in for ' + checkIn.courseName + '.',
      },
      data: {
        type: 'attendance:checked-in',
        sessionId: checkIn.sessionId,
        courseName: checkIn.courseName,
        className: checkIn.className,
      },
      android: {
        priority: 'high',
        notification: { channelId: 'zedclass-attendance' },
      },
      webpush: { notification: { tag: checkIn.sessionId } },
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

module.exports = { notifyLecturerCheckIn };