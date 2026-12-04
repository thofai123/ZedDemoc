const express = require('express');
const prisma = require('../config/db');
const { authenticateLecturer } = require('../middleware/auth');

const router = express.Router();

function webFirebaseConfig() {
  return {
    apiKey: process.env.FIREBASE_WEB_API_KEY || '',
    authDomain: process.env.FIREBASE_WEB_AUTH_DOMAIN || '',
    projectId: process.env.FIREBASE_WEB_PROJECT_ID || '',
    storageBucket: process.env.FIREBASE_WEB_STORAGE_BUCKET || '',
    messagingSenderId: process.env.FIREBASE_WEB_MESSAGING_SENDER_ID || '',
    appId: process.env.FIREBASE_WEB_APP_ID || '',
  };
}

function webPushIsReady() {
  const config = webFirebaseConfig();
  return Object.values(config).every(Boolean) && Boolean(process.env.FIREBASE_WEB_VAPID_KEY);
}

router.get('/config', (req, res) => {
  const config = webFirebaseConfig();
  const serverEnabled = Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
  res.set('Cache-Control', 'no-store');
  return res.json({
    androidEnabled: serverEnabled,
    webEnabled: serverEnabled && webPushIsReady(),
    firebase: webPushIsReady() ? config : null,
    vapidKey: webPushIsReady() ? process.env.FIREBASE_WEB_VAPID_KEY : null,
  });
});

// Imported by firebase-messaging-sw.js. Contains only public Firebase web settings.
router.get('/firebase-config.js', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.type('application/javascript').send(
    'self.ZEDCLASS_FIREBASE_CONFIG=' + JSON.stringify(webPushIsReady() ? webFirebaseConfig() : null) + ';'
  );
});

router.post('/devices', authenticateLecturer, async (req, res) => {
  try {
    const token = typeof req.body.token === 'string' ? req.body.token.trim() : '';
    const platform = typeof req.body.platform === 'string' ? req.body.platform.trim().toLowerCase() : '';
    if (token.length < 20 || token.length > 4096 || !['web', 'android'].includes(platform)) {
      return res.status(400).json({ error: 'A valid push token and web or android platform are required.' });
    }

    await prisma.lecturerPushDevice.upsert({
      where: { token },
      create: { token, platform, lecturerId: req.lecturer.id },
      update: { platform, lecturerId: req.lecturer.id },
    });
    return res.json({ message: 'Push notifications are enabled for this device.' });
  } catch (error) {
    console.error('Push device registration failed:', error.message);
    return res.status(500).json({ error: 'Could not register this device for notifications.' });
  }
});

router.delete('/devices', authenticateLecturer, async (req, res) => {
  try {
    const token = typeof req.body.token === 'string' ? req.body.token.trim() : '';
    if (token) {
      await prisma.lecturerPushDevice.deleteMany({
        where: { token, lecturerId: req.lecturer.id },
      });
    }
    return res.json({ message: 'Push notifications disabled for this device.' });
  } catch (error) {
    console.error('Push device removal failed:', error.message);
    return res.status(500).json({ error: 'Could not disable notifications for this device.' });
  }
});

module.exports = router;