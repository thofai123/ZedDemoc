importScripts('/api/notifications/firebase-config.js');
if (!self.ZEDCLASS_FIREBASE_CONFIG || !self.ZEDCLASS_FIREBASE_CONFIG.apiKey) {
  throw new Error('ZEDCLASS Firebase web messaging is not configured.');
}
importScripts('https://www.gstatic.com/firebasejs/10.13.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.13.2/firebase-messaging-compat.js');

firebase.initializeApp(self.ZEDCLASS_FIREBASE_CONFIG);
const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const notification = payload.notification || {};
  const title = notification.title || 'ZEDCLASS attendance update';
  self.registration.showNotification(title, {
    body: notification.body || 'A student checked in to your class.',
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    tag: payload.data?.sessionId || 'zedclass-attendance',
    data: payload.data || {},
  });
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow('/'));
});