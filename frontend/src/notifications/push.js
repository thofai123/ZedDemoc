import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { getApps, initializeApp } from 'firebase/app';
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { apiRequest } from '../api';

const STORAGE_PREFIX = 'zedclass_push_token_';
let stopForegroundMessages;

function saveDeviceToken(token, lecturerToken, lecturerId, platform) {
  return apiRequest('/notifications/devices', {
    method: 'POST',
    body: JSON.stringify({ token, platform }),
  }, lecturerToken).then(() => {
    localStorage.setItem(STORAGE_PREFIX + lecturerId, token);
    return token;
  });
}

async function enableAndroidNotifications(lecturerToken, lecturerId, config) {
  if (!config.androidEnabled) {
    throw new Error('Firebase push delivery is not configured on the server yet.');
  }

  const permission = await PushNotifications.requestPermissions();
  if (permission.receive !== 'granted') {
    throw new Error('Allow notifications in Android settings to receive lecturer alerts.');
  }

  await PushNotifications.createChannel({
    id: 'zedclass-attendance',
    name: 'Attendance alerts',
    description: 'Student check-in notifications',
    importance: 5,
  });

  let registrationHandle;
  let errorHandle;
  let registrationTimeout;
  let resolveToken;
  let rejectToken;
  let settled = false;
  const tokenPromise = new Promise((resolve, reject) => {
    resolveToken = resolve;
    rejectToken = reject;
  });
  const resolveOnce = (value) => {
    if (settled) return;
    settled = true;
    resolveToken(value);
  };
  const rejectOnce = (error) => {
    if (settled) return;
    settled = true;
    rejectToken(error);
  };

  try {
    registrationHandle = await PushNotifications.addListener('registration', async (event) => {
      try {
        await saveDeviceToken(event.value, lecturerToken, lecturerId, 'android');
        resolveOnce(event.value);
      } catch (error) {
        rejectOnce(error);
      }
    });
    errorHandle = await PushNotifications.addListener('registrationError', (event) => {
      rejectOnce(new Error(event.error || 'Android push registration failed.'));
    });
    await PushNotifications.register();
    registrationTimeout = setTimeout(() => {
      rejectOnce(new Error('Android did not return a push token. Check Firebase Android setup and try again.'));
    }, 20000);
    const token = await tokenPromise;
    localStorage.setItem(STORAGE_PREFIX + lecturerId, token);
    return 'Android notifications are enabled on this device.';
  } finally {
    if (registrationTimeout) clearTimeout(registrationTimeout);
    registrationHandle?.remove();
    errorHandle?.remove();
  }
}
async function enableWebNotifications(lecturerToken, lecturerId, config) {
  if (!config.webEnabled || !config.firebase || !config.vapidKey) {
    throw new Error('Firebase web push is not configured on the server yet.');
  }
  if (!(await isSupported())) {
    throw new Error('This browser does not support web push notifications.');
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Allow browser notifications to receive lecturer alerts.');
  }

  const app = getApps().find((item) => item.name === 'zedclass-notifications') ||
    initializeApp(config.firebase, 'zedclass-notifications');
  const messaging = getMessaging(app);
  const serviceWorker = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
  await navigator.serviceWorker.ready;
  const token = await getToken(messaging, {
    vapidKey: config.vapidKey,
    serviceWorkerRegistration: serviceWorker,
  });
  if (!token) throw new Error('The browser did not return a push token. Check Firebase web push settings.');

  await saveDeviceToken(token, lecturerToken, lecturerId, 'web');
  if (stopForegroundMessages) stopForegroundMessages();
  stopForegroundMessages = onMessage(messaging, (payload) => {
    window.dispatchEvent(new CustomEvent('zedclass-push', { detail: payload }));
  });
  return 'Browser notifications are enabled on this device.';
}

export async function enableLecturerNotifications(lecturerToken, lecturerId) {
  const config = await apiRequest('/notifications/config');
  if (Capacitor.getPlatform() === 'android') {
    return enableAndroidNotifications(lecturerToken, lecturerId, config);
  }
  return enableWebNotifications(lecturerToken, lecturerId, config);
}

export async function disableLecturerNotifications(lecturerToken, lecturerId) {
  const key = STORAGE_PREFIX + lecturerId;
  const token = localStorage.getItem(key);
  try {
    if (token) {
      await apiRequest('/notifications/devices', {
        method: 'DELETE',
        body: JSON.stringify({ token }),
      }, lecturerToken);
    }
  } finally {
    localStorage.removeItem(key);
    if (stopForegroundMessages) {
      stopForegroundMessages();
      stopForegroundMessages = null;
    }
  }
}