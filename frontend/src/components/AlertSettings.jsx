import React, { useState } from 'react';
import { BellOff, VolumeX } from 'lucide-react';
import { backgroundAlertsSupported, backgroundPermission, requestBackgroundAlerts } from '../utils/liveAlerts.js';

function Switch({ id, checked, onChange, label, hint, disabled }) {
  return (
    <label className="alert-switch" htmlFor={id}>
      <span><strong>{label}</strong><small>{hint}</small></span>
      <input id={id} type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <i aria-hidden="true" />
    </label>
  );
}

/** Shared by the bell panel and Settings: choose where silent alerts appear on this device. */
export default function AlertSettings({ prefs, onChange }) {
  const [message, setMessage] = useState('');
  const supported = backgroundAlertsSupported();

  async function toggleBackground(on) {
    setMessage('');
    if (!on) { onChange({ ...prefs, background: false }); return; }
    const permission = await requestBackgroundAlerts();
    if (permission === 'granted') {
      onChange({ ...prefs, background: true });
    } else if (permission === 'denied') {
      setMessage('Notifications are blocked for this site. Allow them in your browser’s site settings, then try again.');
    } else if (permission === 'unsupported') {
      setMessage('This browser can’t show background alerts. Pop-ups still work while the dashboard is open.');
    }
  }

  return (
    <div className="alert-settings">
      <p className="alert-settings-note"><VolumeX size={16} />Alerts are always silent: no sound and no vibration.</p>
      <Switch id="alerts-popups" checked={prefs.popups} onChange={(on) => onChange({ ...prefs, popups: on })}
        label="Pop-ups in the dashboard" hint="A small card in the corner when a student checks in or clocks out." />
      <Switch id="alerts-background" checked={prefs.background && backgroundPermission() === 'granted'} disabled={!supported}
        onChange={toggleBackground}
        label="Also when ZEDCLASS is in the background"
        hint={supported ? 'A silent system notification while this tab is open but hidden.' : 'Not available in this browser.'} />
      {message && <p className="alert-settings-msg" role="alert"><BellOff size={15} />{message}</p>}
    </div>
  );
}
