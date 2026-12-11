import React, { useState, useEffect, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { MapPin, CheckCircle2, Clock, AlertTriangle, Lock, Wifi, WifiOff } from 'lucide-react';
import AttendanceTracking from '../native/attendanceTracking';
import { API_BASE, apiRequest, formatCountdown } from '../api';

const REQUIRED_ATTENDANCE_SECONDS = 50 * 60;

function getAttendanceCountdownSeconds(record, nowMs = Date.now()) {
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
          setGateError('Attendance Cancelled: Android location tracking verified more than 15 minutes outside the classroom range.');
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
      setGateError('Access Restricted: Students can only access ZedDemoc by scanning an active class QR code or opening the session link.');
      setCheckingGate(false);
      return;
    }
    if (!navigator.geolocation) {
      setGateError('Location services are required by ZedDemoc.');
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
      () => {
        if (!checkedInRecord) {
          setGateError('Location Permission Denied: You must grant GPS location consent to register or log in.');
        }
        setCheckingGate(false);
      },
      { enableHighAccuracy: true }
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
        setGateError(`Attendance Cancelled: Continuous tracking detected you left the ${radiusLabel}m classroom vicinity for more than 15 minutes.`);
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
          setGateError(`Attendance Cancelled: Offline tracking logs showed you were outside the ${radiusLabel}m range for over 15 minutes.`);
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
    if ((liveMetrics.totalMinutesInRange || 0) < REQUIRED_ATTENDANCE_SECONDS / 60 || (liveMetrics.randomChecksPassed || 0) < 2) return;
    if (!navigator.geolocation || !checkedInRecord) return;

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
        }
      },
      () => setFormError('Location permission required to confirm attendance and log out.'),
      { enableHighAccuracy: true }
    );
  }

  if (checkingGate) {
    return (
      <div className="glass-card" style={{ maxWidth: '460px', margin: '60px auto', padding: '30px', textAlign: 'center' }}>
        <MapPin size={32} color="#0284c7" style={{ marginBottom: '10px' }} />
        <h2 style={{ margin: '0 0 8px', color: '#0c4a6e' }}>Verifying Classroom Proximity...</h2>
        <p style={{ margin: 0, color: '#475569' }}>Please allow location permission when prompted.</p>
      </div>
    );
  }

  if (gateError) {
    return (
      <div className="glass-card" style={{ maxWidth: '460px', margin: '60px auto', padding: '30px', textAlign: 'center', borderColor: '#fca5a5' }}>
        <AlertTriangle size={36} color="#dc2626" style={{ marginBottom: '10px' }} />
        <h2 style={{ margin: '0 0 8px', color: '#991b1b' }}>ZedDemoc Access Blocked</h2>
        <p style={{ margin: 0, color: '#7f1d1d', lineHeight: 1.5 }}>{gateError}</p>
      </div>
    );
  }

  if (checkedOutMessage) {
    return (
      <div className="glass-card" style={{ maxWidth: '460px', margin: '60px auto', padding: '30px', textAlign: 'center' }}>
        <CheckCircle2 size={42} color="#16a34a" style={{ marginBottom: '10px' }} />
        <h2 style={{ margin: '0 0 8px', color: '#14532d' }}>Attendance Completed</h2>
        <p style={{ margin: 0, color: '#166534' }}>{checkedOutMessage}</p>
      </div>
    );
  }

  if (checkedInRecord) {
    const verifiedMinutes = liveMetrics.totalMinutesInRange || 0;
    const randomChecksPassed = liveMetrics.randomChecksPassed || 0;
    const waitingForChecks = verifiedMinutes >= REQUIRED_ATTENDANCE_SECONDS / 60 && randomChecksPassed < 2;
    const waitingForVerification = attendanceCountdownSeconds === 0 && verifiedMinutes < REQUIRED_ATTENDANCE_SECONDS / 60;
    const isUnlocked = verifiedMinutes >= REQUIRED_ATTENDANCE_SECONDS / 60 && randomChecksPassed >= 2;

    return (
      <div className="glass-card" style={{ maxWidth: '480px', margin: '40px auto', padding: '28px', textAlign: 'center' }}>
        <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
          <span className="badge badge-attended">CONTINUOUS GPS LOCK ACTIVE</span>
          <span className="badge" style={{ background: isOnline ? '#dcfce7' : '#fef3c7', color: isOnline ? '#15803d' : '#b45309' }}>
            {isOnline ? <><Wifi size={12} style={{ verticalAlign: 'middle' }} /> Online</> : <><WifiOff size={12} style={{ verticalAlign: 'middle' }} /> Offline Queue ({queuedCount})</>}
          </span>
          {isAndroidApp && (
            <span className="badge" style={{ background: backgroundTrackingState === 'active' ? '#dcfce7' : backgroundTrackingState === 'failed' ? '#fee2e2' : '#fef3c7', color: backgroundTrackingState === 'active' ? '#15803d' : backgroundTrackingState === 'failed' ? '#b91c1c' : '#b45309' }}>
              {backgroundTrackingState === 'active' ? 'Android background tracking active' : backgroundTrackingState === 'needs-location' ? 'Turn on location to resume checks' : backgroundTrackingState === 'failed' ? 'Background tracking unavailable' : backgroundTrackingState === 'stopped' ? 'Background tracking stopped' : 'Starting background tracking…'}
            </span>
          )}
        </div>

        {isAndroidApp && backgroundTrackingMessage && (
          <div role={'status'} style={{ background: backgroundTrackingState === 'needs-location' ? '#fef3c7' : '#eff6ff', color: backgroundTrackingState === 'needs-location' ? '#92400e' : '#1e3a5f', borderRadius: '10px', padding: '10px', marginBottom: '14px', fontSize: '0.84rem' }}>
            {backgroundTrackingMessage}
          </div>
        )}

        <CheckCircle2 size={40} color="#16a34a" style={{ marginBottom: '8px' }} />
        <h2 style={{ margin: '0 0 8px', color: '#0c4a6e', fontSize: '1.2rem' }}>{checkedInRecord.message}</h2>
        <p style={{ margin: '0 0 16px', color: '#475569', fontSize: '0.92rem' }}>
          Student: <strong>{checkedInRecord.studentName}</strong>
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '16px' }}>
          <div style={{ background: '#e0f2fe', padding: '12px', borderRadius: '12px' }}>
            <div style={{ fontSize: '0.78rem', color: '#0369a1', fontWeight: 700 }}>
              <Lock size={13} style={{ verticalAlign: 'middle', marginRight: '4px' }} />
              {isUnlocked ? 'Attendance Requirements Met' : waitingForChecks ? 'Scheduled GPS Checks' : waitingForVerification ? 'Verified In-Range Time' : '50-Minute Attendance Timer'}
            </div>
            <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#0c4a6e', marginTop: '4px' }}>
              {isUnlocked ? 'READY' : waitingForChecks ? `${randomChecksPassed}/2 PASSED` : waitingForVerification ? `${Math.min(50, verifiedMinutes)}/50 MIN` : formatCountdown(attendanceCountdownSeconds)}
            </div>
            {!isUnlocked && !waitingForChecks && !waitingForVerification && <div style={{ fontSize: '0.68rem', color: '#42728a', marginTop: '3px' }}>Continues from check-in time while offline.</div>}
          </div>

          <div style={{ background: '#f0f9ff', padding: '12px', borderRadius: '12px', border: '1px solid #bae6fd' }}>
            <div style={{ fontSize: '0.78rem', color: '#0369a1', fontWeight: 700 }}>
              <Clock size={13} style={{ verticalAlign: 'middle', marginRight: '4px' }} />
              Class Session Timer
            </div>
            <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#0c4a6e', marginTop: '4px' }}>
              {formatCountdown(sessionRemainingSeconds)}
            </div>
          </div>
        </div>

        <div style={{ background: '#f8fafc', border: '1px solid #bae6fd', padding: '10px', borderRadius: '10px', fontSize: '0.84rem', color: '#334155', marginBottom: '16px' }}>
          Verified In-Range Time: <strong>{verifiedMinutes} mins</strong> • Location checks: <strong>{randomChecksPassed}/2</strong> • Distance: <strong>{liveMetrics.distanceMeters}m</strong> / {radiusLabel}m max
          {queuedCount > 0 && (
            <div style={{ color: '#b45309', marginTop: '4px', fontWeight: 600 }}>
              {queuedCount} offline GPS ping(s) queued — will auto-sync immediately upon reconnection.
            </div>
          )}
        </div>

        {formError && (
          <div style={{ background: '#fee2e2', color: '#b91c1c', padding: '10px', borderRadius: '8px', marginBottom: '12px', fontSize: '0.86rem' }}>
            {formError}
          </div>
        )}

        <button
          className="btn-primary"
          style={{ width: '100%' }}
          disabled={!isUnlocked}
          onClick={handleManualCheckout}
        >
          {isUnlocked
            ? 'Confirm Attendance & Log Out'
            : waitingForChecks
              ? `Waiting for scheduled location checks (${randomChecksPassed}/2)`
              : waitingForVerification
                ? `Waiting for GPS verification (${Math.floor(verifiedMinutes)}/50 verified mins)`
                : `Locked Until 50 Mins Lapse (${formatCountdown(attendanceCountdownSeconds)})`}
        </button>
      </div>
    );
  }

  return (
    <div className="glass-card" style={{ maxWidth: '460px', margin: '40px auto', padding: '28px' }}>
      <span className="badge badge-attended">Within Range ({sessionInfo.distanceMeters}m / {sessionInfo.radiusMeters ?? radiusLabel}m max)</span>
      <h2 style={{ margin: '10px 0 4px', color: '#0c4a6e' }}>{sessionInfo.courseName} ({sessionInfo.className})</h2>
      <p style={{ margin: '0 0 18px', color: '#475569', fontSize: '0.88rem' }}>Session Timer: <strong>{formatCountdown(sessionRemainingSeconds)}</strong></p>
      {!isAndroidApp && /Android/i.test(navigator.userAgent) && (
        <div style={{ margin: '0 0 18px', padding: '12px', border: '1px solid #bfdbfe', borderRadius: '10px', background: '#eff6ff', color: '#1e3a5f', fontSize: '0.88rem' }}>
          For location checks while you switch apps, open this session in the ZEDCLASS Android app.{' '}
          <a href={`zedclass://session?token=${encodeURIComponent(sessionToken)}`} style={{ color: '#245ee6', fontWeight: 700 }}>Open in Android app</a>
        </div>
      )}

      <div style={{ display: 'flex', gap: '8px', marginBottom: '18px' }}>
        <button type="button" className={!isFirstTime ? 'btn-primary' : 'btn-secondary'} style={{ flex: 1 }} onClick={() => setIsFirstTime(false)}>Returning Student</button>
        <button type="button" className={isFirstTime ? 'btn-primary' : 'btn-secondary'} style={{ flex: 1 }} onClick={() => setIsFirstTime(true)}>First-Time Registration</button>
      </div>

      {formError && <div style={{ background: '#fee2e2', color: '#b91c1c', padding: '10px', borderRadius: '8px', marginBottom: '14px', fontSize: '0.88rem' }}>{formError}</div>}

      <form onSubmit={handleStudentSubmit} autoComplete="on" style={{ display: 'grid', gap: '14px' }}>
        {isFirstTime && (
          <div>
            <label htmlFor="student-fullname" style={{ display: 'block', fontWeight: 600, marginBottom: '6px', fontSize: '0.88rem' }}>Full Name</label>
            <input id="student-fullname" name="name" autoComplete="name" className="input-field" placeholder="Enter your full name" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
          </div>
        )}
        <div>
          <label htmlFor="student-id" style={{ display: 'block', fontWeight: 600, marginBottom: '6px', fontSize: '0.88rem' }}>Unique Student ID</label>
          <input id="student-id" name="username" autoComplete="username" className="input-field" placeholder="e.g., 202145892" value={studentId} onChange={(e) => setStudentId(e.target.value)} required />
        </div>
        <div>
          <label htmlFor="student-pin" style={{ display: 'block', fontWeight: 600, marginBottom: '6px', fontSize: '0.88rem' }}>{isFirstTime ? 'Create a PIN' : 'PIN'} (up to 6 letters or numbers)</label>
          <input id="student-pin" name="password" type="password" autoComplete={isFirstTime ? 'new-password' : 'current-password'} maxLength={6} className="input-field" placeholder="Up to 6 characters" value={pin} onChange={(e) => setPin(e.target.value.replace(/[^a-z0-9]/gi, '').slice(0, 6))} required />
        </div>
        {isFirstTime && (
          <div>
            <label htmlFor="student-recovery-email" style={{ display: 'block', fontWeight: 600, marginBottom: '6px', fontSize: '0.88rem' }}>Recovery email</label>
            <input id="student-recovery-email" name="email" type="email" autoComplete="email" className="input-field" placeholder="you@example.com" value={studentEmail} onChange={(e) => { setStudentEmail(e.target.value); setStudentOtpSent(false); }} required />
            <button type="button" className="btn-secondary" style={{ width: '100%', marginTop: '8px' }} disabled={studentActionLoading} onClick={() => sendStudentEmailCode('STUDENT_REGISTER')}>
              {studentActionLoading ? 'Sending code…' : studentOtpSent ? 'Send another code' : 'Verify email and send code'}
            </button>
            {studentOtpSent && (
              <div style={{ marginTop: '10px' }}>
                <label htmlFor="student-email-code" style={{ display: 'block', fontWeight: 600, marginBottom: '6px', fontSize: '0.88rem' }}>6-digit email code</label>
                <input id="student-email-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="input-field" placeholder="000000" value={studentOtpCode} onChange={(e) => setStudentOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required />
              </div>
            )}
          </div>
        )}
        {!isFirstTime && (
          <details style={{ border: '1px solid #dbe6f3', borderRadius: '10px', padding: '12px' }}>
            <summary style={{ cursor: 'pointer', color: '#245ee6', fontWeight: 700 }}>Add or update recovery email</summary>
            <p style={{ color: '#60758f', fontSize: '0.82rem', margin: '9px 0' }}>This requires your current PIN. Students with older accounts can add an email here before they need PIN recovery.</p>
            <label htmlFor="student-recovery-email" style={{ display: 'block', fontWeight: 600, marginBottom: '6px', fontSize: '0.88rem' }}>Recovery email</label>
            <input id="student-recovery-email" name="email" type="email" autoComplete="email" className="input-field" placeholder="you@example.com" value={studentEmail} onChange={(e) => { setStudentEmail(e.target.value); setStudentOtpSent(false); }} />
            <button type="button" className="btn-secondary" style={{ width: '100%', marginTop: '8px' }} disabled={studentActionLoading} onClick={() => sendStudentEmailCode('STUDENT_RECOVERY_EMAIL')}>
              {studentActionLoading ? 'Sending code…' : studentOtpSent ? 'Send another code' : 'Send verification code'}
            </button>
            {studentOtpSent && (
              <div style={{ marginTop: '10px' }}>
                <label htmlFor="student-email-code" style={{ display: 'block', fontWeight: 600, marginBottom: '6px', fontSize: '0.88rem' }}>6-digit email code</label>
                <input id="student-email-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="input-field" placeholder="000000" value={studentOtpCode} onChange={(e) => setStudentOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
                <button type="button" className="btn-primary" style={{ width: '100%', marginTop: '8px' }} disabled={studentActionLoading || studentOtpCode.length !== 6} onClick={verifyStudentRecoveryEmail}>Verify and save email</button>
              </div>
            )}
          </details>
        )}
        {studentActionMessage && <div role="status" style={{ color: '#176c59', background: '#eaf8f3', borderRadius: '8px', padding: '9px', fontSize: '0.84rem' }}>{studentActionMessage}</div>}
        {studentActionError && <div role="alert" style={{ color: '#a12835', background: '#fff0f1', borderRadius: '8px', padding: '9px', fontSize: '0.84rem' }}>{studentActionError}</div>}
        <button type="submit" className="btn-primary" disabled={submitting || (isFirstTime && (!studentOtpSent || studentOtpCode.length !== 6))}>{submitting ? 'Verifying...' : isFirstTime ? 'Register & Check In' : 'Log In & Mark Attending'}</button>
        {!isFirstTime && (
          <button type="button" className="btn-secondary" style={{ width: '100%' }} onClick={() => { setShowPinRecovery((value) => !value); setStudentActionError(''); setStudentActionMessage(''); }}>
            {showPinRecovery ? 'Close PIN recovery' : 'Forgot your PIN?'}
          </button>
        )}
        {showPinRecovery && !isFirstTime && (
          <section style={{ border: '1px solid #dbe6f3', borderRadius: '12px', padding: '14px', display: 'grid', gap: '10px' }}>
            <strong style={{ color: '#19365c' }}>Reset your check-in PIN</strong>
            <p style={{ margin: 0, color: '#60758f', fontSize: '0.84rem' }}>We send the code to the verified recovery email saved on your student account.</p>
            <input aria-label="Student ID or recovery email" autoComplete="username" className="input-field" placeholder="Student ID or recovery email" value={pinRecoveryIdentifier} onChange={(e) => { setPinRecoveryIdentifier(e.target.value); setPinRecoveryCodeSent(false); }} />
            <button type="button" className="btn-secondary" disabled={studentActionLoading} onClick={sendPinRecoveryCode}>{studentActionLoading ? 'Sending code…' : 'Email me a reset code'}</button>
            {pinRecoveryCodeSent && (
              <>
                <input aria-label="6-digit reset code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="input-field" placeholder="6-digit email code" value={pinRecoveryCode} onChange={(e) => setPinRecoveryCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
                <input aria-label="New check-in PIN" type="password" autoComplete="new-password" maxLength={6} className="input-field" placeholder="New PIN (up to 6 letters/numbers)" value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/[^a-z0-9]/gi, '').slice(0, 6))} />
                <button type="button" className="btn-primary" disabled={studentActionLoading || pinRecoveryCode.length !== 6 || newPin.length < 1} onClick={resetStudentPin}>{studentActionLoading ? 'Updating PIN…' : 'Reset PIN'}</button>
              </>
            )}
          </section>
        )}
      </form>
    </div>
  );
}
