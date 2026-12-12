import React, { useEffect, useState } from 'react';
import { Bell, BellOff, CheckCircle2, Clock3, LogOut, MapPin, Monitor, Moon, RotateCcw, ShieldCheck, Sun, Timer, UserRound } from 'lucide-react';
import { getThemePreference, onThemeChange, setThemePreference } from '../utils/theme';
import { apiRequest } from '../api';

const DEFAULT_RADIUS = 100;
const RADIUS_OPTIONS = [
  { value: 50, label: '50 m', hint: 'Small classroom or lab' },
  { value: 100, label: '100 m', hint: 'Standard (default)' },
  { value: 150, label: '150 m', hint: 'Large lecture hall' },
  { value: 200, label: '200 m', hint: 'Wide area or several buildings' },
];

const DEFAULT_DURATION = 120;
const DURATION_OPTIONS = [
  { value: 60, label: '60 min', hint: 'Short lecture or tutorial' },
  { value: 120, label: '120 min', hint: 'Standard (default)' },
  { value: 180, label: '180 min', hint: 'Long lab or double period' },
];

export default function LecturerSettings({
  token, lecturer, savedRadius, onRadiusSaved, savedDuration = DEFAULT_DURATION, onDurationSaved, activeSession,
  pushEnabled, pushLoading, pushMessage, pushError, onEnablePush, onDisablePush, onLogout,
}) {
  const [selected, setSelected] = useState(savedRadius);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [theme, setTheme] = useState(getThemePreference);
  useEffect(() => onThemeChange(setTheme), []);
  const [selectedDuration, setSelectedDuration] = useState(savedDuration);
  const [savingDuration, setSavingDuration] = useState(false);
  const [durationMessage, setDurationMessage] = useState('');
  const [durationError, setDurationError] = useState('');

  useEffect(() => { setSelected(savedRadius); }, [savedRadius]);
  useEffect(() => { setSelectedDuration(savedDuration); }, [savedDuration]);

  const durationChanged = selectedDuration !== savedDuration;
  const liveExpiresAt = activeSession?.expiresAt;

  async function saveDuration(value = selectedDuration) {
    setSavingDuration(true);
    setDurationMessage('');
    setDurationError('');
    try {
      const data = await apiRequest('/settings', {
        method: 'PATCH',
        body: JSON.stringify({ sessionDurationMinutes: value }),
      }, token);
      onDurationSaved?.(data.sessionDurationMinutes);
      setSelectedDuration(data.sessionDurationMinutes);
      setDurationMessage(data.message);
    } catch (err) {
      setDurationError(err.message);
    } finally {
      setSavingDuration(false);
    }
  }

  const hasChanges = selected !== savedRadius;
  const liveRadius = activeSession?.radiusMeters;

  async function saveRadius(value = selected) {
    setSaving(true);
    setMessage('');
    setError('');
    try {
      const data = await apiRequest('/settings', {
        method: 'PATCH',
        body: JSON.stringify({ geofenceRadiusMeters: value }),
      }, token);
      onRadiusSaved(data.geofenceRadiusMeters);
      setSelected(data.geofenceRadiusMeters);
      setMessage(data.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="workspace-settings">
      <section className="workspace-hero">
        <div>
          <p className="workspace-eyebrow"><i />PREFERENCES</p>
          <h1>Settings</h1>
          <p className="workspace-hero-copy">Control how attendance works for your classes.</p>
        </div>
      </section>

      <section className="workspace-settings-card" aria-labelledby="settings-range-title">
        <header>
          <span className="workspace-settings-icon"><MapPin size={22} /></span>
          <div>
            <h2 id="settings-range-title">Attendance range</h2>
            <p>Students must be within this distance of where you start the class.</p>
          </div>
        </header>

        <div className="workspace-radius-grid" role="radiogroup" aria-label="Attendance range in metres">
          {RADIUS_OPTIONS.map((option) => (
            <button
              type="button"
              key={option.value}
              role="radio"
              aria-checked={selected === option.value}
              className={`workspace-radius-option ${selected === option.value ? 'is-selected' : ''}`}
              onClick={() => { setSelected(option.value); setMessage(''); setError(''); }}
            >
              <strong>{option.label}</strong>
              <span>{option.hint}</span>
              {selected === option.value && <CheckCircle2 size={18} className="workspace-radius-check" />}
            </button>
          ))}
        </div>

        <p className="workspace-settings-note">
          Phone GPS can drift by 10–30 m, especially indoors. Very small ranges may mark students outside by mistake.
        </p>
        {liveRadius && (
          <p className="workspace-settings-note">
            Your live session keeps its {liveRadius} m range. Changes apply from the next class you start.
          </p>
        )}

        <div className="workspace-settings-actions">
          <button type="button" className="workspace-primary-button workspace-settings-save" disabled={!hasChanges || saving} onClick={() => saveRadius()}>
            {saving ? 'Saving…' : 'Save range'}
          </button>
          <button type="button" className="workspace-text-button" disabled={saving || (selected === DEFAULT_RADIUS && savedRadius === DEFAULT_RADIUS)} onClick={() => { setSelected(DEFAULT_RADIUS); saveRadius(DEFAULT_RADIUS); }}>
            <RotateCcw size={16} />Reset to default ({DEFAULT_RADIUS} m)
          </button>
        </div>
        {message && <p role="status" className="workspace-settings-msg is-ok">{message}</p>}
        {error && <p role="alert" className="workspace-settings-msg is-error">{error}</p>}
      </section>

      <section className="workspace-settings-card" aria-labelledby="settings-duration-title">
        <header>
          <span className="workspace-settings-icon"><Timer size={22} /></span>
          <div>
            <h2 id="settings-duration-title">Class duration</h2>
            <p>How long each class session stays open for check-in and tracking.</p>
          </div>
        </header>

        <div className="workspace-radius-grid workspace-duration-grid" role="radiogroup" aria-label="Class duration in minutes">
          {DURATION_OPTIONS.map((option) => (
            <button
              type="button"
              key={option.value}
              role="radio"
              aria-checked={selectedDuration === option.value}
              className={`workspace-radius-option ${selectedDuration === option.value ? 'is-selected' : ''}`}
              onClick={() => { setSelectedDuration(option.value); setDurationMessage(''); setDurationError(''); }}
            >
              <strong>{option.label}</strong>
              <span>{option.hint}</span>
              {selectedDuration === option.value && <CheckCircle2 size={18} className="workspace-radius-check" />}
            </button>
          ))}
        </div>

        {liveExpiresAt && (
          <p className="workspace-settings-note">
            Your live session keeps its current end time. Changes apply from the next class you start.
          </p>
        )}

        <div className="workspace-settings-actions">
          <button type="button" className="workspace-primary-button workspace-settings-save" disabled={!durationChanged || savingDuration} onClick={() => saveDuration()}>
            {savingDuration ? 'Saving…' : 'Save duration'}
          </button>
          <button type="button" className="workspace-text-button" disabled={savingDuration || (selectedDuration === DEFAULT_DURATION && savedDuration === DEFAULT_DURATION)} onClick={() => { setSelectedDuration(DEFAULT_DURATION); saveDuration(DEFAULT_DURATION); }}>
            <RotateCcw size={16} />Reset to default ({DEFAULT_DURATION} min)
          </button>
        </div>
        {durationMessage && <p role="status" className="workspace-settings-msg is-ok">{durationMessage}</p>}
        {durationError && <p role="alert" className="workspace-settings-msg is-error">{durationError}</p>}
      </section>

      <section className="workspace-settings-card" aria-labelledby="settings-notify-title">
        <header>
          <span className="workspace-settings-icon">{pushEnabled ? <Bell size={22} /> : <BellOff size={22} />}</span>
          <div>
            <h2 id="settings-notify-title">Notifications</h2>
            <p>Get an alert when a student checks in, even while the dashboard is in the background.</p>
          </div>
        </header>
        <p className="workspace-settings-status">This device: <strong>{pushEnabled ? 'On' : 'Off'}</strong></p>
        <div className="workspace-settings-actions">
          <button type="button" className="workspace-primary-button workspace-settings-save" disabled={pushLoading} onClick={onEnablePush}>
            {pushLoading ? 'Working…' : pushEnabled ? 'Refresh access' : 'Turn on for this device'}
          </button>
          {pushEnabled && (
            <button type="button" className="workspace-text-button" disabled={pushLoading} onClick={onDisablePush}>Turn off</button>
          )}
        </div>
        {pushMessage && <p role="status" className="workspace-settings-msg is-ok">{pushMessage}</p>}
        {pushError && <p role="alert" className="workspace-settings-msg is-error">{pushError}</p>}
      </section>

      <section className="workspace-settings-card" aria-labelledby="settings-theme-title">
        <header>
          <span className="workspace-settings-icon">{theme === 'dark' ? <Moon size={22} /> : theme === 'light' ? <Sun size={22} /> : <Monitor size={22} />}</span>
          <div>
            <h2 id="settings-theme-title">Appearance</h2>
            <p>Saved on this device. “Match device” follows your phone or computer’s dark mode.</p>
          </div>
        </header>
        <div className="workspace-radius-grid workspace-duration-grid" role="radiogroup" aria-label="Theme">
          {[
            { value: 'system', label: 'Match device', icon: Monitor },
            { value: 'light', label: 'Light', icon: Sun },
            { value: 'dark', label: 'Dark', icon: Moon },
          ].map(({ value, label, icon: Icon }) => (
            <button type="button" key={value} role="radio" aria-checked={theme === value}
              className={`workspace-radius-option workspace-theme-option ${theme === value ? 'is-selected' : ''}`}
              onClick={() => { setTheme(value); setThemePreference(value); }}>
              <Icon size={20} /><strong>{label}</strong>
              {theme === value && <CheckCircle2 size={18} className="workspace-radius-check" />}
            </button>
          ))}
        </div>
      </section>

      <section className="workspace-settings-card" aria-labelledby="settings-rules-title">
        <header>
          <span className="workspace-settings-icon"><ShieldCheck size={22} /></span>
          <div>
            <h2 id="settings-rules-title">Session rules</h2>
            <p>How every class session works.</p>
          </div>
        </header>
        <ul className="workspace-settings-rules">
          <li><Clock3 size={17} />Sessions last {savedDuration} minutes (change this under Class duration).</li>
          <li><ShieldCheck size={17} />Leaving the range for over 15 minutes cancels a student’s attendance.</li>
          <li><MapPin size={17} />Students get random location checks while attending.</li>
        </ul>
      </section>

      <section className="workspace-settings-card" aria-labelledby="settings-account-title">
        <header>
          <span className="workspace-settings-icon"><UserRound size={22} /></span>
          <div>
            <h2 id="settings-account-title">Account</h2>
            <p>{lecturer.fullName}{lecturer.email ? ` · ${lecturer.email}` : ''}</p>
          </div>
        </header>
        <div className="workspace-settings-actions">
          <button type="button" className="workspace-text-button" onClick={onLogout}><LogOut size={16} />Log out</button>
        </div>
      </section>
    </div>
  );
}
