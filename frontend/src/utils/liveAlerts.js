// Silent check-in / check-out alerts for the lecturer dashboard.
// Pop-ups never play a sound: they are visual only, and system notifications are sent with silent: true.
import { formatZambianTime } from './format.js';

const PREFS_KEY = 'zedclass_alert_prefs';
const DEFAULT_PREFS = { popups: true, background: false };

export function getAlertPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return { ...DEFAULT_PREFS, ...(saved && typeof saved === 'object' ? saved : {}) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveAlertPrefs(prefs) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* private mode: keep for this visit */ }
}

export function backgroundAlertsSupported() {
  return typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator;
}

export function backgroundPermission() {
  return backgroundAlertsSupported() ? Notification.permission : 'unsupported';
}

/** Turns a server event into the text shown in a pop-up. */
export function describeAlert(event) {
  const name = event?.studentName || 'A student';
  const time = formatZambianTime(event?.at || event?.checkInTime || new Date());
  const course = event?.courseName || 'your class';
  if (event?.type === 'checked-out') {
    const minutes = Number(event.minutesInRange) || 0;
    return {
      tone: 'out',
      title: event.how === 'completed' ? `${name} stayed the whole class` : `${name} clocked out`,
      detail: [minutes ? `${minutes} min in class` : null, course, time].filter(Boolean).join(' · '),
    };
  }
  return {
    tone: 'in',
    title: `${name} checked in`,
    detail: [event?.studentId, course, time].filter(Boolean).join(' · '),
  };
}

let registrationPromise = null;
function alertWorker() {
  if (!registrationPromise) {
    registrationPromise = navigator.serviceWorker.register('/alerts/sw.js', { scope: '/alerts/' }).catch(() => null);
  }
  return registrationPromise;
}

/** Asks the browser for permission once. Returns 'granted', 'denied', 'default' or 'unsupported'. */
export async function requestBackgroundAlerts() {
  if (!backgroundAlertsSupported()) return 'unsupported';
  const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
  if (permission === 'granted') await alertWorker();
  return permission;
}

/** Shows a silent system notification (used only while the dashboard tab is hidden). */
export async function showSilentSystemAlert(event) {
  if (backgroundPermission() !== 'granted') return false;
  const { title, detail } = describeAlert(event);
  const options = {
    body: detail,
    silent: true,
    renotify: false,
    tag: `zedclass-${event.type}-${event.sessionId}-${event.studentId}`,
    icon: '/favicon.svg',
    badge: '/favicon.svg',
  };
  try {
    const registration = await alertWorker();
    if (registration?.showNotification) {
      await registration.showNotification(title, options);
      return true;
    }
    new Notification(title, options); // eslint-disable-line no-new
    return true;
  } catch {
    return false;
  }
}
