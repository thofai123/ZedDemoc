import { API_BASE } from '../api.js';

// All dates are shown in Zambian time (CAT, Africa/Lusaka). Every helper accepts a Date,
// an ISO string or a timestamp, and returns a placeholder instead of throwing on bad input.

function toDate(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function zambiaDateKey(value = new Date()) {
  const date = toDate(value);
  if (!date) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lusaka', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function formatZambianDate(value) {
  const date = toDate(value);
  if (!date) return '—';
  return new Intl.DateTimeFormat('en-ZM', {
    timeZone: 'Africa/Lusaka', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  }).format(date);
}

export function formatZambianTime(value) {
  const date = toDate(value);
  if (!date) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lusaka', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(date);
}

/** CSS modifier for an attendance percentage: good / fair / low / none. */
export function rateTone(rate) {
  if (rate === null || rate === undefined) return 'none';
  if (rate >= 85) return 'good';
  if (rate >= 75) return 'fair';
  return 'low';
}

export function formatRate(rate) {
  return rate === null || rate === undefined ? '—' : `${rate}%`;
}

/** Fetch an authenticated file and save it with the server's (or a fallback) file name. */
export async function downloadWithAuth(path, token, fallbackName) {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  } catch {
    throw new Error('Cannot reach ZEDCLASS. Check your internet connection and try again.');
  }
  if (!response.ok) {
    let message = `Download failed (HTTP ${response.status}).`;
    try { message = (await response.json()).error || message; } catch { /* not JSON */ }
    throw new Error(message);
  }
  const disposition = response.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/);
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = match?.[1] || fallbackName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}
