import React, { useEffect } from 'react';
import { LogIn, LogOut, X } from 'lucide-react';
import { describeAlert } from '../utils/liveAlerts.js';

const SHOW_FOR_MS = 7000;

function Toast({ alert, onDismiss }) {
  const { tone, title, detail } = describeAlert(alert);
  useEffect(() => {
    const timer = setTimeout(() => onDismiss(alert.key), SHOW_FOR_MS);
    return () => clearTimeout(timer);
  }, [alert.key, onDismiss]);

  return (
    <div className={`alert-toast is-${tone}`}>
      <span className="alert-toast-icon" aria-hidden="true">{tone === 'out' ? <LogOut size={18} /> : <LogIn size={18} />}</span>
      <div><strong>{title}</strong><span>{detail}</span></div>
      <button type="button" onClick={() => onDismiss(alert.key)} aria-label="Dismiss"><X size={16} /></button>
    </div>
  );
}

/** Silent, visual-only pop-ups in the corner of the dashboard. */
export default function AlertToasts({ alerts, onDismiss }) {
  return (
    <div className="alert-toasts" role="status" aria-live="polite">
      {alerts.map((alert) => <Toast key={alert.key} alert={alert} onDismiss={onDismiss} />)}
    </div>
  );
}
