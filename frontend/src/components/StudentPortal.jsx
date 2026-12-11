import React, { useState, useEffect, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  AlertTriangle, CheckCircle2, Clock, KeyRound, LocateFixed, Lock, LogOut, MapPin, RefreshCw,
  ShieldCheck, UserPlus, UserRound, Wifi, WifiOff,
} from 'lucide-react';
import AttendanceTracking from '../native/attendanceTracking';
import { API_BASE, apiRequest, formatCountdown } from '../api';

// Fallback only: the server sends requiredMinutes (80% of the class length).
const DEFAULT_REQUIRED_MINUTES = 48;

function requiredMinutesFor(record) {
  const value = Number(record?.requiredMinutes);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_REQUIRED_MINUTES;
}

function getAttendanceCountdownSeconds(record, nowMs = Date.now()) {
  const REQUIRED_ATTENDANCE_SECONDS = requiredMinutesFor(record) * 60;
  const checkInMs = record?.checkInTime ? new Date(record.checkInTime).getTime() : NaN;
  if (Number.isFinite(checkInMs)) {
    return Math.max(0, Math.ceil((checkInMs + REQUIRED_ATTENDANCE_SECONDS * 1000 - nowMs) / 1000));
  }
  const verifiedSeconds = Math.max(0, Number(record?.totalMinutesInRange) || 0) * 60;
  return Math.max(0, REQUIRED_ATTENDANCE_SECONDS - verifiedSeconds);
}

export default function StudentPortal({ sessionToken }) {
  const queueStorageKey = `zeddemoc_ping_queue_${sessionToken}`;
  const activeStorageKey = `zeddemoc_student_active_${sessionToken}`;
  const isAndroidApp = Capacitor.getPlatform() === 'android';

  const [coords, setCoords] = useState(null);
  const [sessionInfo, setSessionInfo] = useState(null);
  const [gateError, setGateError] = useState('');
  const [checkingGate, setCheckingGate] = useState(true);

  const [isFirstTime, setIsFirstTime] = useState(false);
  const [studentId, setStudentId] = useState('');
  const [fullName, setFullName] = useState('');
  const [pin, setPin] = useState('');
  const [studentEmail, setStudentEmail] = useState('');
  const [studentOtpCode, setStudentOtpCode] = useState('');
  const [studentOtpSent, setStudentOtpSent] = useState(false);
  const [studentActionMessage, setStudentActionMessage] = useState('');
  const [studentActionError, setStudentActionError] = useState('');
  const [studentActionLoading, setStudentActionLoading] = useState(false);
  const [showPinRecovery, setShowPinRecovery] = useState(false);
  const [pinRecoveryIdentifier, setPinRecoveryIdentifier] = useState('');
  const [pinRecoveryCodeSent, setPinRecoveryCodeSent] = useState(false);
  const [pinRecoveryCode, setPinRecoveryCode] = useState('');
  const [newPin, setNewPin] = useState('');
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [checkedInRecord, setCheckedInRecord] = useState(() => {
    const saved = localStorage.getItem(activeStorageKey);
    return saved ? JSON.parse(saved) : null;
  });
  const [sessionRemainingSeconds, setSessionRemainingSeconds] = useState(0);
  const [attendanceCountdownSeconds, setAttendanceCountdownSeconds] = useState(() => getAttendanceCountdownSeconds(checkedInRecord));
  const [backgroundTrackingState, setBackgroundTrackingState] = useState('idle');
  const [backgroundTrackingMessage, setBackgroundTrackingMessage] = useState('');
  const [liveMetrics, setLiveMetrics] = useState({ distanceMeters: 0, totalMinutesInRange: checkedInRecord?.totalMinutesInRange || 0, randomChecksPassed: checkedInRecord?.randomChecksPassed || 0, withinRange: true });
  const radiusLabel = liveMetrics.radiusMeters ?? checkedInRecord?.radiusMeters ?? sessionInfo?.radiusMeters ?? 100;
  const [queuedCount, setQueuedCount] = useState(() => {
    const q = localStorage.getItem(queueStorageKey);
    return q ? JSON.parse(q).length : 0;
  });
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [checkedOutMessage, setCheckedOutMessage] = useState('');
  const [confirmingCheckout, setConfirmingCheckout] = useState(false);

  const lastSentTimestampRef = useRef(0);

  useEffect(() => {
    if (!isAndroidApp || !checkedInRecord) return undefined;
    let mounted = true;
    setBackgroundTrackingState('starting');
    const apiBaseUrl = new URL(API_BASE, window.location.origin).toString().replace(/\/+$/, '');
    AttendanceTracking.startTracking({
      recordId: checkedInRecord.recordId,
      sessionToken,
      apiBaseUrl,
      checkInTime: checkedInRecord.checkInTime,
      expiresAt: checkedInRecord.expiresAt,
      studentName: checkedInRecord.studentName,
    }).then(() => {
      if (mounted) setBackgroundTrackingState('active');
    }).catch((err) => {
      if (!mounted) return;
      setBackgroundTrackingState('failed');
      setBackgroundTrackingMessage('Android background tracking could not start. Keep this screen open while attendance is active. ' + err.message);
    });
    return () => { mounted = false; };
  }, [isAndroidApp, checkedInRecord?.recordId, sessionToken]);

  useEffect(() => {
    if (!isAndroidApp || !checkedInRecord || checkedOutMessage || gateError) return undefined;
    let mounted = true;
    async function refreshNativeStatus() {
      try {
        const status = await AttendanceTracking.getStatus();
        if (!mounted) return;
        setQueuedCount(status.pendingCount || 0);
        const trackingBlocked = status.lastError && /location permission|GPS provider|Turn on device location/i.test(status.lastError);
        setBackgroundTrackingMessage(status.lastError || '');
        setBackgroundTrackingState((current) => {
          if (trackingBlocked) return /Turn on device location/i.test(status.lastError) ? 'needs-location' : 'failed';
          if (status.isTracking) return 'active';
          return current === 'active' || current === 'starting' ? 'stopped' : current;
        });
        if (!status.latest) return;
        const latest = status.latest;
        setLiveMetrics((previous) => ({ ...previous, ...latest }));
        if (latest.status === 'ABSENT') {
          localStorage.removeItem(activeStorageKey);
          setGateError('Attendance cancelled: your phone was outside the classroom range for more than 15 minutes.');
        } else if (latest.status === 'ATTENDED') {
          localStorage.removeItem(activeStorageKey);
          setCheckedOutMessage(`Attendance completed (${latest.totalMinutesInRange} verified minutes). You have been logged out.`);
        } else if (latest.sessionActive === false) {
          localStorage.removeItem(activeStorageKey);
          setCheckedOutMessage('The class session has ended. Your attendance log has been finalized and you are logged out.');
        }
      } catch {
        // The foreground service continues independently if the web view is temporarily unavailable.
      }
    }
    refreshNativeStatus();
    const statusTimer = setInterval(refreshNativeStatus, 5000);
    return () => {
      mounted = false;
      clearInterval(statusTimer);
    };
  }, [isAndroidApp, checkedInRecord?.recordId, checkedOutMessage, gateError]);

  useEffect(() => {
    function handleOnline() {
      setIsOnline(true);
      flushOfflineQueue();
    }
    function handleOffline() {
      setIsOnline(false);
    }
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [checkedInRecord]);

  useEffect(() => {
    if (!sessionToken) {
      setGateError('Scan your lecturer’s class QR code, or open the session link they shared, to check in.');
      setCheckingGate(false);
      return;
    }
    if (!navigator.geolocation) {
      setGateError('This browser can’t share your location, which ZEDCLASS needs to confirm you’re in class. Try Chrome or Safari.');
      setCheckingGate(false);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setCoords({ lat, lng });
        try {
          const data = await apiRequest(`/students/session/${sessionToken}?lat=${lat}&lng=${lng}`);
          setSessionInfo(data);
          setSessionRemainingSeconds(data.remainingSeconds);
        } catch (err) {
          if (!checkedInRecord) setGateError(err.message);
        } finally {
          setCheckingGate(false);
        }
      },
      (geoError) => {
        if (!checkedInRecord) {
          setGateError(geoError?.code === 1
            ? 'Location access was blocked. Allow location for this site in your browser settings, then try again.'
            : 'We couldn’t get a GPS location fix. Turn on location, move near a window, then try again.');
        }
        setCheckingGate(false);
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
    );
  }, [sessionToken]);

  async function recordOrQueuePing(lat, lng, pingType = 'CONTINUOUS_WATCH') {
    if (!checkedInRecord) return;

    const payload = {
      recordId: checkedInRecord.recordId,
      lat,
      lng,
      pingType,
    };

    if (!navigator.onLine) {
      const existing = JSON.parse(localStorage.getItem(queueStorageKey) || '[]');
      existing.push(payload);
      localStorage.setItem(queueStorageKey, JSON.stringify(existing));
      setQueuedCount(existing.length);
      return;
    }

    try {
      await flushOfflineQueue();
      const res = await apiRequest('/students/ping', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setLiveMetrics(res);
      localStorage.setItem(activeStorageKey, JSON.stringify({
        ...checkedInRecord,
        totalMinutesInRange: res.totalMinutesInRange,
        randomChecksPassed: res.randomChecksPassed || 0,
        nextRandomCheckAt: res.nextRandomCheckAt,
        status: res.status,
      }));

      if (res.status === 'ABSENT') {
        localStorage.removeItem(activeStorageKey);
        setGateError(`Attendance cancelled: you were more than ${radiusLabel} m from the classroom for over 15 minutes.`);
      } else if (res.status === 'ATTENDED') {
        localStorage.removeItem(activeStorageKey);
        setCheckedOutMessage(`Attendance completed (${res.totalMinutesInRange} real minutes verified). You have been logged out.`);
      } else if (res.sessionActive === false) {
        localStorage.removeItem(activeStorageKey);
        setCheckedOutMessage('The class session has ended. Your attendance log has been finalized and you are logged out.');
      }
    } catch {
      const existing = JSON.parse(localStorage.getItem(queueStorageKey) || '[]');
      existing.push(payload);
      localStorage.setItem(queueStorageKey, JSON.stringify(existing));
      setQueuedCount(existing.length);
    }
  }

  async function flushOfflineQueue() {
    const existing = JSON.parse(localStorage.getItem(queueStorageKey) || '[]');
    if (existing.length === 0 || !checkedInRecord) return;

    try {
      const syncRes = await apiRequest('/students/sync-pings', {
        method: 'POST',
        body: JSON.stringify({ recordId: checkedInRecord.recordId, pings: existing }),
      });
      localStorage.removeItem(queueStorageKey);
      setQueuedCount(0);

      if (syncRes.latest) {
        setLiveMetrics(syncRes.latest);
        localStorage.setItem(activeStorageKey, JSON.stringify({
          ...checkedInRecord,
          totalMinutesInRange: syncRes.latest.totalMinutesInRange,
          randomChecksPassed: syncRes.latest.randomChecksPassed || 0,
          nextRandomCheckAt: syncRes.latest.nextRandomCheckAt,
          status: syncRes.latest.status,
        }));
        if (syncRes.latest.status === 'ABSENT') {
          localStorage.removeItem(activeStorageKey);
          setGateError(`Attendance cancelled: your saved location checks show you were outside the ${radiusLabel} m range for over 15 minutes.`);
        } else if (syncRes.latest.status === 'ATTENDED') {
          localStorage.removeItem(activeStorageKey);
          setCheckedOutMessage(`Attendance completed (${syncRes.latest.totalMinutesInRange} verified minutes, ${syncRes.latest.randomChecksPassed}/2 scheduled checks). You have been logged out.`);
        }
      }
    } catch {
      // Retain queue until network stabilizes
    }
  }

  useEffect(() => {
    if (!checkedInRecord || checkedOutMessage || gateError) return;

    function updateCountdowns() {
      const nowMs = Date.now();
      setAttendanceCountdownSeconds(getAttendanceCountdownSeconds(checkedInRecord, nowMs));
      if (checkedInRecord.expiresAt) {
        const rem = Math.max(0, Math.floor((new Date(checkedInRecord.expiresAt).getTime() - nowMs) / 1000));
        setSessionRemainingSeconds(rem);
        if (rem === 0) {
          localStorage.removeItem(activeStorageKey);
          setCheckedOutMessage('The class window has ended. You have been automatically logged out.');
        }
      }
    }

    updateCountdowns();
    const timerTick = setInterval(updateCountdowns, 1000);
    document.addEventListener('visibilitychange', updateCountdowns);
    window.addEventListener('focus', updateCountdowns);

    let watchId = null;
    let heartbeat13Min = null;
    const useWebLocationTracking = !isAndroidApp || backgroundTrackingState === 'failed' || backgroundTrackingState === 'stopped';
    if (useWebLocationTracking && navigator.geolocation) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          const now = Date.now();
          if (now - lastSentTimestampRef.current >= 60 * 1000) {
            lastSentTimestampRef.current = now;
            recordOrQueuePing(pos.coords.latitude, pos.coords.longitude, 'CONTINUOUS_WATCH');
          }
        },
        null,
        { enableHighAccuracy: true, maximumAge: 30000, timeout: 20000 }
      );
      heartbeat13Min = setInterval(() => {
        navigator.geolocation.getCurrentPosition(
          (pos) => recordOrQueuePing(pos.coords.latitude, pos.coords.longitude, 'INTERVAL_13M'),
          null,
          { enableHighAccuracy: true }
        );
      }, 13 * 60 * 1000);
    }

    return () => {
      clearInterval(timerTick);
      document.removeEventListener('visibilitychange', updateCountdowns);
      window.removeEventListener('focus', updateCountdowns);
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      if (heartbeat13Min !== null) clearInterval(heartbeat13Min);
    };
  }, [checkedInRecord, checkedOutMessage, gateError, isAndroidApp, backgroundTrackingState]);

  async function sendStudentEmailCode(purpose) {
    setStudentActionError('');
    setStudentActionMessage('');
    if (!studentId.trim() || !studentEmail.trim()) {
      setStudentActionError('Enter the Student ID and email address first.');
      return;
    }
    if (purpose === 'STUDENT_RECOVERY_EMAIL' && !pin) {
      setStudentActionError('Enter your current PIN to protect the recovery email change.');
      return;
    }

    setStudentActionLoading(true);
    try {
      const payload = { purpose, studentId: studentId.trim(), email: studentEmail.trim(), sessionToken, lat: coords?.lat, lng: coords?.lng };
      if (purpose === 'STUDENT_RECOVERY_EMAIL') payload.pin = pin;
      const result = await apiRequest('/students/send-otp', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setStudentOtpSent(true);
      setStudentOtpCode('');
      setStudentActionMessage(result.message);
    } catch (error) {
      setStudentOtpSent(false);
      setStudentActionError(error.message);
    } finally {
      setStudentActionLoading(false);
    }
  }

  async function verifyStudentRecoveryEmail() {
    setStudentActionError('');
    setStudentActionMessage('');
    setStudentActionLoading(true);
    try {
      const result = await apiRequest('/students/recovery-email/verify', {
        method: 'POST',
        body: JSON.stringify({
          studentId: studentId.trim(),
          sessionToken,
          lat: coords?.lat,
          lng: coords?.lng,
          pin,
          email: studentEmail.trim(),
          otpCode: studentOtpCode,
        }),
      });
      setStudentActionMessage(result.message);
      setStudentOtpSent(false);
      setStudentOtpCode('');
    } catch (error) {
      setStudentActionError(error.message);
    } finally {
      setStudentActionLoading(false);
    }
  }

  async function sendPinRecoveryCode() {
    setStudentActionError('');
    setStudentActionMessage('');
    if (!pinRecoveryIdentifier.trim()) {
      setStudentActionError('Enter your Student ID or verified recovery email.');
      return;
    }
    setStudentActionLoading(true);
    try {
      const result = await apiRequest('/students/recovery/send-code', {
        method: 'POST',
        body: JSON.stringify({ identifier: pinRecoveryIdentifier.trim(), sessionToken, lat: coords?.lat, lng: coords?.lng }),
      });
      setPinRecoveryCodeSent(true);
      setStudentActionMessage(result.message);
    } catch (error) {
      setStudentActionError(error.message);
    } finally {
      setStudentActionLoading(false);
    }
  }

  async function resetStudentPin() {
    setStudentActionError('');
    setStudentActionMessage('');
    setStudentActionLoading(true);
    try {
      const result = await apiRequest('/students/recovery/reset-pin', {
        method: 'POST',
        body: JSON.stringify({
          identifier: pinRecoveryIdentifier.trim(),
          sessionToken,
          lat: coords?.lat,
          lng: coords?.lng,
          otpCode: pinRecoveryCode,
          newPin,
        }),
      });
      setStudentActionMessage(result.message);
      setPinRecoveryCodeSent(false);
      setPinRecoveryCode('');
      setNewPin('');
      if (!pinRecoveryIdentifier.includes('@')) {
        setStudentId(pinRecoveryIdentifier.trim());
        setPin('');
      }
    } catch (error) {
      setStudentActionError(error.message);
    } finally {
      setStudentActionLoading(false);
    }
  }

  async function handleStudentSubmit(e) {
    e.preventDefault();
    setFormError('');
    setSubmitting(true);
    try {
      const res = await apiRequest('/students/checkin', {
        method: 'POST',
        body: JSON.stringify({ sessionToken, studentId, fullName, pin, email: studentEmail, otpCode: studentOtpCode, lat: coords.lat, lng: coords.lng, isFirstTime }),
      });
      localStorage.setItem(activeStorageKey, JSON.stringify(res));
      setCheckedInRecord(res);
      setAttendanceCountdownSeconds(getAttendanceCountdownSeconds(res));
      setLiveMetrics((prev) => ({ ...prev, totalMinutesInRange: res.totalMinutesInRange || 0, randomChecksPassed: res.randomChecksPassed || 0 }));
      setSessionRemainingSeconds(res.remainingSeconds);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleManualCheckout() {
    if ((liveMetrics.totalMinutesInRange || 0) < (liveMetrics.requiredMinutes || requiredMinutesFor(checkedInRecord)) || (liveMetrics.randomChecksPassed || 0) < 2) return;
    if (!navigator.geolocation || !checkedInRecord || confirmingCheckout) return;
    setFormError('');
    setConfirmingCheckout(true);

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          await flushOfflineQueue();
          const res = await apiRequest('/students/checkout', {
            method: 'POST',
            body: JSON.stringify({ recordId: checkedInRecord.recordId, lat: pos.coords.latitude, lng: pos.coords.longitude }),
          });
          if (isAndroidApp) {
            try { await AttendanceTracking.stopTracking(); } catch {}
          }
          localStorage.removeItem(activeStorageKey);
          setCheckedOutMessage(res.message);
        } catch (err) {
          setFormError(err.message);
        } finally {
          setConfirmingCheckout(false);
        }
      },
      (geoError) => {
        setConfirmingCheckout(false);
        setFormError(geoError?.code === 1
          ? 'Allow location for this site so ZEDCLASS can confirm you’re still in class.'
          : 'Couldn’t confirm your location. Move near a window and tap the button again.');
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 }
    );
  }

  // ---------------------------------------------------------------------------
  // UI: a four-step flow — 1 Location · 2 Sign in · 3 In class · 4 Done.
  // ---------------------------------------------------------------------------
  const STEPS = ['Location', 'Sign in', 'In class', 'Done'];
  const currentStep = checkingGate ? 0 : checkedOutMessage ? 3 : checkedInRecord ? 2 : 1;

  // failedAt: index of the step that failed, or null.
  function renderSteps(failedAt = null) {
    const activeStep = failedAt ?? currentStep;
    return (
      <ol className="student-steps" aria-label="Check-in progress">
        {STEPS.map((label, index) => {
          const state = index === failedAt ? 'failed'
            : index < activeStep ? 'done' : index === activeStep ? 'current' : 'todo';
          return (
            <li key={label} className={`is-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
              <span>{state === 'done' ? <CheckCircle2 size={15} /> : index + 1}</span>
              <small>{label}</small>
            </li>
          );
        })}
      </ol>
    );
  }

  if (checkingGate) {
    return (
      <main className="student-shell">
        {renderSteps()}
        <section className="student-card student-center" aria-live="polite">
          <span className="student-hero-icon is-pulse"><LocateFixed size={30} /></span>
          <h2>Checking you’re in the classroom</h2>
          <p>When your browser asks, tap <strong>Allow</strong> so ZEDCLASS can confirm your location.</p>
          <p className="student-hint">Indoors, this can take up to 15 seconds.</p>
        </section>
      </main>
    );
  }

  if (gateError) {
    const kind = /cancel/i.test(gateError) ? 'cancelled'
      : !sessionToken ? 'no-session'
        : /out of bounds|away/i.test(gateError) ? 'range'
          : /location|browser/i.test(gateError) ? 'location'
            : 'blocked';
    const titles = {
      cancelled: 'Attendance cancelled',
      'no-session': 'Scan the class QR code',
      location: 'Location needed',
      range: 'You’re too far from the classroom',
      blocked: 'You can’t check in right now',
    };
    const rangeMatch = kind === 'range' && gateError.match(/(\d+)\s*m away.*?within (\d+)\s*m/i);
    const message = rangeMatch
      ? `You’re about ${Number(rangeMatch[1]).toLocaleString('en-GB')} m from the classroom. You need to be within ${rangeMatch[2]} m to check in.`
      : gateError;
    return (
      <main className="student-shell">
        {renderSteps(kind === 'cancelled' ? 2 : 0)}
        <section className="student-card student-center is-error" role="alert">
          <span className="student-hero-icon is-error">{kind === 'location' ? <MapPin size={30} /> : <AlertTriangle size={30} />}</span>
          <h2>{titles[kind]}</h2>
          <p>{message}</p>
          {kind === 'location' && (
            <ol className="student-help-list">
              <li>Turn on location (GPS) on your phone.</li>
              <li>Tap the lock or ⓘ icon next to the web address and allow <strong>Location</strong>.</li>
              <li>Come back here and tap <strong>Try again</strong>.</li>
            </ol>
          )}
          {kind === 'range' && <p className="student-hint">Phone GPS can be off by 10–30 m indoors. If you’re in class, move nearer a window or the front of the room, then try again.</p>}
          {kind !== 'no-session' && kind !== 'cancelled' && (
            <button type="button" className="student-primary" onClick={() => window.location.reload()}><RefreshCw size={18} />Try again</button>
          )}
          {kind === 'cancelled' && <p className="student-hint">If you think this is a mistake, speak to your lecturer — they can correct your attendance.</p>}
        </section>
      </main>
    );
  }

  if (checkedOutMessage) {
    return (
      <main className="student-shell">
        {renderSteps()}
        <section className="student-card student-center is-success" role="status">
          <span className="student-hero-icon is-success"><CheckCircle2 size={34} /></span>
          <h2>You’re all done</h2>
          <p>{checkedOutMessage}</p>
          <p className="student-hint">You can close this page.</p>
        </section>
      </main>
    );
  }

  if (checkedInRecord) {
    const requiredMinutes = liveMetrics.requiredMinutes || requiredMinutesFor(checkedInRecord);
    const verifiedMinutes = liveMetrics.totalMinutesInRange || 0;
    const randomChecksPassed = liveMetrics.randomChecksPassed || 0;
    const minutesMet = verifiedMinutes >= requiredMinutes;
    const checksMet = randomChecksPassed >= 2;
    const isUnlocked = minutesMet && checksMet;
    const waitingForVerification = attendanceCountdownSeconds === 0 && !minutesMet;
    const elapsedFraction = 1 - attendanceCountdownSeconds / (requiredMinutes * 60);
    const progress = isUnlocked ? 1 : Math.max(0, Math.min(1, Math.max(elapsedFraction, verifiedMinutes / requiredMinutes)));
    const radius = Number(radiusLabel) || 100;
    const distance = Math.max(0, Math.round(Number(liveMetrics.distanceMeters) || 0));
    const inRange = liveMetrics.withinRange !== false && distance <= radius;
    const ringCircumference = 2 * Math.PI * 52;
    const trackingLabel = {
      active: 'Background tracking on',
      'needs-location': 'Turn on location',
      failed: 'Keep this screen open',
      stopped: 'Background tracking stopped',
    }[backgroundTrackingState] || 'Starting background tracking…';

    return (
      <main className="student-shell">
        {renderSteps()}
        <section className="student-card">
          <div className="student-chip-row">
            <span className={`student-chip ${inRange ? 'is-good' : 'is-warn'}`}><MapPin size={14} />{inRange ? 'In range' : 'Outside range'}</span>
            <span className={`student-chip ${isOnline ? 'is-good' : 'is-warn'}`}>
              {isOnline ? <><Wifi size={14} />Online</> : <><WifiOff size={14} />Offline{queuedCount ? ` · ${queuedCount} saved` : ''}</>}
            </span>
            {isAndroidApp && (
              <span className={`student-chip ${backgroundTrackingState === 'active' ? 'is-good' : 'is-warn'}`}><ShieldCheck size={14} />{trackingLabel}</span>
            )}
          </div>

          <h2 className="student-title">You’re checked in, {String(checkedInRecord.studentName || '').split(' ')[0] || 'student'}</h2>
          <p className="student-subtitle">Keep this page open and stay in the classroom. You can confirm attendance once both steps below are done.</p>

          {isAndroidApp && backgroundTrackingMessage && (
            <p className={`student-note ${backgroundTrackingState === 'needs-location' ? 'is-warn' : ''}`} role="status">{backgroundTrackingMessage}</p>
          )}

          <div className="student-progress">
            <svg viewBox="0 0 120 120" className="student-ring" aria-hidden="true">
              <circle cx="60" cy="60" r="52" className="student-ring-track" />
              <circle cx="60" cy="60" r="52" className={`student-ring-fill ${isUnlocked ? 'is-done' : ''}`}
                strokeDasharray={ringCircumference} strokeDashoffset={ringCircumference * (1 - progress)} />
            </svg>
            <div className="student-progress-label" aria-live="polite">
              {isUnlocked
                ? <><CheckCircle2 size={26} /><strong>Ready</strong></>
                : waitingForVerification
                  ? <><strong>{Math.min(requiredMinutes, Math.floor(verifiedMinutes))}/{requiredMinutes}</strong><small>verified minutes</small></>
                  : minutesMet
                    ? <><strong>{randomChecksPassed}/2</strong><small>checks passed</small></>
                    : <><strong>{formatCountdown(attendanceCountdownSeconds).replace(/^00:/, '')}</strong><small>until {requiredMinutes} min</small></>}
            </div>
          </div>

          <ul className="student-checklist">
            <li className={minutesMet ? 'is-done' : ''}>
              <span>{minutesMet ? <CheckCircle2 size={19} /> : <Clock size={19} />}</span>
              <div><strong>{requiredMinutes} minutes in class</strong><small>{Math.min(requiredMinutes, Math.floor(verifiedMinutes))} of {requiredMinutes} verified{waitingForVerification ? ' · waiting for location updates' : ''}</small></div>
            </li>
            <li className={checksMet ? 'is-done' : ''}>
              <span>{checksMet ? <CheckCircle2 size={19} /> : <LocateFixed size={19} />}</span>
              <div><strong>2 surprise location checks</strong><small>{randomChecksPassed} of 2 passed · they happen automatically</small></div>
            </li>
          </ul>

          <div className="student-distance">
            <div><span>Distance from class</span><strong>{distance} m <small>of {radius} m allowed</small></strong></div>
            <div className="student-distance-bar" role="meter" aria-valuemin={0} aria-valuemax={radius} aria-valuenow={Math.min(distance, radius)} aria-label="Distance from classroom">
              <i className={inRange ? '' : 'is-warn'} style={{ width: `${Math.min(100, (distance / radius) * 100)}%` }} />
            </div>
          </div>

          <div className="student-meta">
            <span><Clock size={15} />Class ends in <strong>{formatCountdown(sessionRemainingSeconds)}</strong></span>
            {queuedCount > 0 && <span className="is-warn"><WifiOff size={15} />{queuedCount} location update{queuedCount === 1 ? '' : 's'} will sync when you’re back online</span>}
          </div>

          {formError && <p className="student-error" role="alert">{formError}</p>}

          <button type="button" className="student-primary" disabled={!isUnlocked || confirmingCheckout} onClick={handleManualCheckout}>
            {confirmingCheckout ? <><LocateFixed size={18} />Confirming your location…</>
              : isUnlocked ? <><LogOut size={18} />Confirm attendance &amp; finish</> : <><Lock size={17} />Unlocks when both steps are done</>}
          </button>
        </section>
      </main>
    );
  }

  if (!sessionInfo) {
    return (
      <main className="student-shell">
        {renderSteps(0)}
        <section className="student-card student-center is-error" role="alert">
          <span className="student-hero-icon is-error"><AlertTriangle size={30} /></span>
          <h2>Couldn’t load this class</h2>
          <p>Check your internet connection and try again.</p>
          <button type="button" className="student-primary" onClick={() => window.location.reload()}><RefreshCw size={18} />Try again</button>
        </section>
      </main>
    );
  }

  const canSubmit = !submitting && (!isFirstTime || (studentOtpSent && studentOtpCode.length === 6));

  return (
    <main className="student-shell">
      {renderSteps()}
      <section className="student-class-banner">
        <div>
          <small>Checking in to</small>
          <h2>{sessionInfo.courseName}</h2>
          <p>{sessionInfo.className}</p>
        </div>
        <div className="student-banner-side">
          <span className="student-chip is-good"><MapPin size={14} />{Math.round(sessionInfo.distanceMeters)} m away · in range</span>
          <span className="student-banner-timer"><Clock size={14} />Class ends in {formatCountdown(sessionRemainingSeconds)}</span>
        </div>
      </section>

      <section className="student-card">
        {!isAndroidApp && /Android/i.test(navigator.userAgent) && (
          <p className="student-note">
            Tip: the ZEDCLASS Android app keeps location checks running when you switch apps.{' '}
            <a href={`zedclass://session?token=${encodeURIComponent(sessionToken)}`}>Open in the app</a>
          </p>
        )}

        <div className="student-segmented" role="tablist" aria-label="Account type">
          <button type="button" role="tab" aria-selected={!isFirstTime} className={!isFirstTime ? 'is-selected' : ''} onClick={() => { setIsFirstTime(false); setFormError(''); }}>
            <UserRound size={17} />Returning student
          </button>
          <button type="button" role="tab" aria-selected={isFirstTime} className={isFirstTime ? 'is-selected' : ''} onClick={() => { setIsFirstTime(true); setShowPinRecovery(false); setFormError(''); }}>
            <UserPlus size={17} />New student
          </button>
        </div>

        {formError && <p className="student-error" role="alert">{formError}</p>}

        <form onSubmit={handleStudentSubmit} autoComplete="on" className="student-form">
          {isFirstTime && (
            <label className="student-field">
              <span>Full name</span>
              <input id="student-fullname" name="name" autoComplete="name" className="input-field" placeholder="As it appears on your student card" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
            </label>
          )}
          <label className="student-field">
            <span>Student ID</span>
            <input id="student-id" name="username" autoComplete="username" inputMode="text" className="input-field" placeholder="e.g. 202145892" value={studentId} onChange={(e) => setStudentId(e.target.value)} required />
          </label>
          <label className="student-field">
            <span>{isFirstTime ? 'Create a PIN' : 'PIN'}</span>
            <input id="student-pin" name="password" type="password" autoComplete={isFirstTime ? 'new-password' : 'current-password'} maxLength={6} className="input-field" placeholder="Up to 6 letters or numbers" value={pin} onChange={(e) => setPin(e.target.value.replace(/[^a-z0-9]/gi, '').slice(0, 6))} required />
            {isFirstTime && <small>You’ll use this PIN every time you check in.</small>}
          </label>

          {isFirstTime && (
            <div className="student-subflow" role="group" aria-labelledby="recovery-email-label">
              <div className="student-subflow-title" id="recovery-email-label"><strong>Recovery email</strong><small>So you can reset a forgotten PIN</small></div>
              <div className="student-inline">
                <input id="student-recovery-email" name="email" type="email" autoComplete="email" className="input-field" placeholder="you@example.com" value={studentEmail} onChange={(e) => { setStudentEmail(e.target.value); setStudentOtpSent(false); }} required aria-label="Recovery email" />
                <button type="button" className="student-secondary" disabled={studentActionLoading} onClick={() => sendStudentEmailCode('STUDENT_REGISTER')}>
                  {studentActionLoading ? 'Sending…' : studentOtpSent ? 'Resend' : 'Send code'}
                </button>
              </div>
              {studentOtpSent && (
                <label className="student-field">
                  <span>6-digit code from your email</span>
                  <input id="student-email-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="input-field student-code" placeholder="000000" value={studentOtpCode} onChange={(e) => setStudentOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required />
                </label>
              )}
              {!studentOtpSent && <small className="student-hint">Send yourself a code first — you’ll need it to finish registering.</small>}
            </div>
          )}

          {studentActionMessage && <p className="student-success" role="status">{studentActionMessage}</p>}
          {studentActionError && <p className="student-error" role="alert">{studentActionError}</p>}

          <button type="submit" className="student-primary" disabled={!canSubmit}>
            {submitting ? 'Checking you in…' : isFirstTime ? <><UserPlus size={18} />Register &amp; check in</> : <><CheckCircle2 size={18} />Check in</>}
          </button>
        </form>

        {!isFirstTime && (
          <div className="student-links">
            <button type="button" className="student-link" onClick={() => { setShowPinRecovery((value) => !value); setStudentActionError(''); setStudentActionMessage(''); }}>
              <KeyRound size={15} />{showPinRecovery ? 'Close PIN reset' : 'Forgot your PIN?'}
            </button>
          </div>
        )}

        {showPinRecovery && !isFirstTime && (
          <section className="student-subflow" aria-labelledby="pin-reset-title">
            <h3 id="pin-reset-title">Reset your PIN</h3>
            <p className="student-hint">We’ll email a code to the recovery email on your account.</p>
            <div className="student-inline">
              <input aria-label="Student ID or recovery email" autoComplete="username" className="input-field" placeholder="Student ID or recovery email" value={pinRecoveryIdentifier} onChange={(e) => { setPinRecoveryIdentifier(e.target.value); setPinRecoveryCodeSent(false); }} />
              <button type="button" className="student-secondary" disabled={studentActionLoading} onClick={sendPinRecoveryCode}>{studentActionLoading ? 'Sending…' : 'Email code'}</button>
            </div>
            {pinRecoveryCodeSent && (
              <>
                <input aria-label="6-digit reset code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="input-field student-code" placeholder="6-digit code" value={pinRecoveryCode} onChange={(e) => setPinRecoveryCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
                <input aria-label="New PIN" type="password" autoComplete="new-password" maxLength={6} className="input-field" placeholder="New PIN (up to 6 letters or numbers)" value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/[^a-z0-9]/gi, '').slice(0, 6))} />
                <button type="button" className="student-primary" disabled={studentActionLoading || pinRecoveryCode.length !== 6 || newPin.length < 1} onClick={resetStudentPin}>{studentActionLoading ? 'Updating…' : 'Save new PIN'}</button>
              </>
            )}
          </section>
        )}

        {!isFirstTime && (
          <details className="student-subflow student-details">
            <summary>Add or change your recovery email</summary>
            <p className="student-hint">Enter your Student ID and current PIN above first.</p>
            <div className="student-inline">
              <input id="student-recovery-email-update" name="email" type="email" autoComplete="email" className="input-field" placeholder="you@example.com" value={studentEmail} onChange={(e) => { setStudentEmail(e.target.value); setStudentOtpSent(false); }} aria-label="Recovery email" />
              <button type="button" className="student-secondary" disabled={studentActionLoading} onClick={() => sendStudentEmailCode('STUDENT_RECOVERY_EMAIL')}>{studentActionLoading ? 'Sending…' : studentOtpSent ? 'Resend' : 'Send code'}</button>
            </div>
            {studentOtpSent && (
              <div className="student-inline">
                <input id="student-email-code-update" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="input-field student-code" placeholder="000000" value={studentOtpCode} onChange={(e) => setStudentOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))} aria-label="6-digit email code" />
                <button type="button" className="student-secondary" disabled={studentActionLoading || studentOtpCode.length !== 6} onClick={verifyStudentRecoveryEmail}>Verify</button>
              </div>
            )}
          </details>
        )}
      </section>
      <p className="student-privacy"><ShieldCheck size={14} />Your location is only used to confirm your attendance during this class.</p>
    </main>
  );
}
