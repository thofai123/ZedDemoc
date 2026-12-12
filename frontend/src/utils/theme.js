// Light / dark / follow-the-device theme. The choice is stored per browser.
const STORAGE_KEY = 'zedclass_theme';
const media = typeof window !== 'undefined' && window.matchMedia
  ? window.matchMedia('(prefers-color-scheme: dark)')
  : null;

export function getThemePreference() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch { return 'system'; }
}

function apply(preference) {
  const dark = preference === 'dark' || (preference === 'system' && media?.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#121a27' : '#f4f7fc');
}

export function setThemePreference(preference) {
  try {
    if (preference === 'system') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, preference);
  } catch { /* storage unavailable: still apply for this visit */ }
  apply(preference);
  try { window.dispatchEvent(new CustomEvent('zedclass-theme', { detail: preference })); } catch { /* old browsers */ }
}

/** Keeps a component's copy of the preference in step when it changes elsewhere. */
export function onThemeChange(callback) {
  const handler = (event) => callback(event.detail);
  window.addEventListener('zedclass-theme', handler);
  return () => window.removeEventListener('zedclass-theme', handler);
}

/** Call once before the first render so the page never flashes the wrong theme. */
export function initTheme() {
  apply(getThemePreference());
  media?.addEventListener?.('change', () => {
    if (getThemePreference() === 'system') apply('system');
  });
}
