import React, { useState, useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import AttendanceTracking from './native/attendanceTracking';
import { apiRequest } from './api';
import LecturerDashboard from './components/LecturerDashboard';
import StudentPortal from './components/StudentPortal';
import Footer from './components/Footer';
import LecturerLanding from './components/LecturerLanding';

export default function App() {
  const params = new URLSearchParams(window.location.search);
  const [deepLinkStudentToken, setDeepLinkStudentToken] = useState(null);
  const studentToken = params.get('token') || deepLinkStudentToken;
  const isStudentRoute = window.location.pathname.startsWith('/student') || Boolean(studentToken);

  // 'login' | 'register' | 'forgot'
  const [authMode, setAuthMode] = useState('register');

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);

  const [infoMsg, setInfoMsg] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const [token, setToken] = useState(() => localStorage.getItem('zeddemoc_token'));
  const [lecturer, setLecturer] = useState(() => {
    const saved = localStorage.getItem('zeddemoc_lecturer');
    return saved ? JSON.parse(saved) : null;
  });
  const [calendarYear, setCalendarYear] = useState(2026);

  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return undefined;
    let mounted = true;
    let listenerHandle;
    const applyLaunchUrl = (url) => {
      if (!url) return;
      try {
        const parsed = new URL(url);
        if (parsed.protocol === 'zedclass:' && parsed.hostname === 'session') {
          const sessionToken = parsed.searchParams.get('token');
          if (sessionToken && mounted) setDeepLinkStudentToken(sessionToken);
        }
      } catch {
        // Ignore malformed external URLs and keep the app on its current screen.
      }
    };
    AttendanceTracking.getLaunchUrl().then(({ url }) => applyLaunchUrl(url)).catch(() => {});
    AttendanceTracking.addListener('sessionLinkOpened', ({ url }) => applyLaunchUrl(url))
      .then((handle) => {
        listenerHandle = handle;
        if (!mounted) listenerHandle.remove();
      })
      .catch(() => {});
    return () => {
      mounted = false;
      listenerHandle?.remove();
    };
  }, []);

  useEffect(() => {
    apiRequest('/health').then((res) => setCalendarYear(res.calendarYear)).catch(() => {});
  }, []);

  function switchAuthMode(mode) {
    setAuthMode(mode);
    setError('');
    setInfoMsg('');
    setOtpCode('');
    setOtpSent(false);
  }

  async function handleSendOtp() {
    setError('');
    setInfoMsg('');
    if (!email.trim()) {
      setError('Please enter your @gmail.com, @outlook.com, or @yahoo.com email first.');
      return;
    }

    setSendingOtp(true);
    try {
      const purpose = authMode === 'forgot' ? 'RESET_PASSWORD' : 'REGISTER';
      const res = await apiRequest('/auth/send-otp', {
        method: 'POST',
        body: JSON.stringify({ email, purpose }),
      });
      setOtpSent(true);
      setInfoMsg(res.message);

    } catch (err) {
      setError(err.message);
    } finally {
      setSendingOtp(false);
    }
  }

  // The browser (Chrome/Google Password Manager) stores the password, never ZEDCLASS.
  // The user decides whether to save it; unsupported browsers use their own form prompt.
  async function offerToSaveCredential(loginEmail, loginPassword, displayName) {
    if (!window.PasswordCredential || !navigator.credentials?.store) return;
    try {
      const cred = new window.PasswordCredential({
        id: loginEmail.trim().toLowerCase(),
        password: loginPassword,
        name: displayName || loginEmail,
      });
      await navigator.credentials.store(cred);
    } catch {
      // Saving is optional and must never block signing in.
    }
  }

  async function handleLecturerAuth(e) {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    if (authMode === 'register' || authMode === 'forgot') {
      if (password.length < 8 || !/\d/.test(password) || !/[^A-Za-z0-9\s]/.test(password)) {
        setError('Use at least 8 characters, including a number and a symbol.');
        return;
      }
      if (authMode === 'register' && password !== confirmPassword) {
        setError('Your passwords do not match.');
        return;
      }
    }
    if ((authMode === 'register' || authMode === 'forgot') && (!otpSent || otpCode.length !== 6)) {
      setError('Request and enter your 6-digit email verification code first.');
      return;
    }
    setLoading(true);

    try {
      if (authMode === 'forgot') {
        const res = await apiRequest('/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ email, otpCode, newPassword: password }),
        });
        // Update the browser's saved password so it doesn't keep offering the old one.
        await offerToSaveCredential(email, password);
        setInfoMsg(res.message);
        setAuthMode('login');
        setOtpCode('');
        setOtpSent(false);
        return;
      }

      const endpoint = authMode === 'register' ? '/auth/register' : '/auth/login';
      const payload =
        authMode === 'register'
          ? { fullName, email, password, otpCode }
          : { email, password };

      const data = await apiRequest(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      // Ask the browser / Google Password Manager to offer saving these credentials.
      await offerToSaveCredential(email, password, data.lecturer.fullName);

      localStorage.setItem('zeddemoc_token', data.token);
      localStorage.setItem('zeddemoc_lecturer', JSON.stringify(data.lecturer));
      setToken(data.token);
      setLecturer(data.lecturer);
      setCalendarYear(data.calendarYear);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function handleLogout() {
    localStorage.removeItem('zeddemoc_token');
    localStorage.removeItem('zeddemoc_lecturer');
    setToken(null);
    setLecturer(null);
  }

  useEffect(() => {
    function onSignedOut() {
      handleLogout();
      setError('Your sign-in has expired. Please log in again.');
    }
    window.addEventListener('zedclass-signed-out', onSignedOut);
    return () => window.removeEventListener('zedclass-signed-out', onSignedOut);
  }, []);

  if (isStudentRoute) {
    return (
      <div className="student-page">
        <div>
          <header className="student-topbar">
            <span className="student-brand">ZED<span>CLASS</span></span>
            <span className="student-topbar-label">Student check-in</span>
          </header>
          <StudentPortal sessionToken={studentToken} />
        </div>
        <Footer calendarYear={calendarYear} />
      </div>
    );
  }

  if (token && lecturer) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
        <LecturerDashboard token={token} lecturer={lecturer} onLogout={handleLogout} />
        <Footer calendarYear={calendarYear} />
      </div>
    );
  }



  return (
    <div className="landing-shell-wrap">
      <LecturerLanding
        authMode={authMode}
        onModeChange={switchAuthMode}
        fullName={fullName}
        setFullName={setFullName}
        email={email}
        setEmail={setEmail}
        password={password}
        setPassword={setPassword}
        confirmPassword={confirmPassword}
        setConfirmPassword={setConfirmPassword}
        otpCode={otpCode}
        setOtpCode={setOtpCode}
        otpSent={otpSent}
        sendingOtp={sendingOtp}
        onSendOtp={handleSendOtp}
        onSubmit={handleLecturerAuth}
        error={error}
        infoMsg={infoMsg}
        loading={loading}
      />
      <Footer calendarYear={calendarYear} />
    </div>
  );
}
