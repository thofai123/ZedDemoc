import React, { useState, useEffect } from 'react';
import { MailCheck } from 'lucide-react';
import { apiRequest } from './api';
import LecturerDashboard from './components/LecturerDashboard';
import StudentPortal from './components/StudentPortal';
import Footer from './components/Footer';
import GuestWorkspace from './components/GuestWorkspace';

export default function App() {
  const params = new URLSearchParams(window.location.search);
  const studentToken = params.get('token');
  const isStudentRoute = window.location.pathname.startsWith('/student') || Boolean(studentToken);

  // 'login' | 'register' | 'forgot'
  const [authMode, setAuthMode] = useState('login');
  const [showAuthPage, setShowAuthPage] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
      if (res.devCode) {
        setOtpCode(res.devCode);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSendingOtp(false);
    }
  }

  async function handleLecturerAuth(e) {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setLoading(true);

    try {
      if (authMode === 'forgot') {
        const res = await apiRequest('/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ email, otpCode, newPassword: password }),
        });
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

      // Trigger browser / Google Credential Management API save prompt if supported
      if (window.PasswordCredential) {
        try {
          const cred = new window.PasswordCredential({
            id: email.trim().toLowerCase(),
            password,
            name: data.lecturer.fullName,
          });
          await navigator.credentials.store(cred);
        } catch {
          // Standard form submission also triggers native browser password save prompt
        }
      }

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

  if (isStudentRoute) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
        <div>
          <header style={{ textAlign: 'center', paddingTop: '24px' }}>
            <h1 style={{ margin: 0, color: '#0369a1', letterSpacing: '1px' }}>ZedDemoc</h1>
            <p style={{ margin: '4px 0 0', color: '#0284c7', fontSize: '0.88rem', fontWeight: 600 }}>Geofenced Student Attendance Portal</p>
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
    <div className="app-shell">
      <GuestWorkspace
        onLogin={() => {
          switchAuthMode('login');
          setShowAuthPage(true);
        }}
        onRegister={() => {
          switchAuthMode('register');
          setShowAuthPage(true);
        }}
      />
      <Footer calendarYear={calendarYear} />
      {showAuthPage && (
        <div
          className="auth-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowAuthPage(false);
          }}
        >
          <section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-dialog-title">
            <header className="auth-modal-heading">
              <div>
                <span className="auth-modal-brand">ZEDCLASS</span>
                <h2 id="auth-dialog-title">
                  {authMode === 'register' ? 'Create your lecturer account' : authMode === 'forgot' ? 'Reset your password' : 'Lecturer sign in'}
                </h2>
              </div>
              <button type="button" className="auth-modal-close" aria-label="Close" onClick={() => setShowAuthPage(false)}>×</button>
            </header>

            <div className="auth-modal-tabs" role="tablist" aria-label="Lecturer account options">
              <button
                type="button"
                role="tab"
                aria-selected={authMode === 'login'}
                className={authMode === 'login' ? 'btn-primary' : 'btn-secondary'}
                onClick={() => switchAuthMode('login')}
              >
                Log in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={authMode === 'register'}
                className={authMode === 'register' ? 'btn-primary' : 'btn-secondary'}
                onClick={() => switchAuthMode('register')}
              >
                Register
              </button>
            </div>

            <p className="auth-modal-note">Lecturer accounts use Gmail, Outlook, or Yahoo email addresses.</p>

            {error && <div className="auth-modal-message auth-modal-error" role="alert">{error}</div>}
            {infoMsg && <div className="auth-modal-message auth-modal-success" role="status">{infoMsg}</div>}

            <form onSubmit={handleLecturerAuth} autoComplete="on" className="auth-modal-form">
              {authMode === 'register' && (
                <label>
                  <span>Full name</span>
                  <input
                    name="name"
                    type="text"
                    autoComplete="name"
                    className="input-field"
                    placeholder="e.g., Dr. Lighton Phiri"
                    value={fullName}
                    onChange={(event) => setFullName(event.target.value)}
                    required
                  />
                </label>
              )}

              <label>
                <span>Email address</span>
                <div className="auth-modal-email-row">
                  <input
                    name="username"
                    type="email"
                    autoComplete="username email"
                    className="input-field"
                    placeholder="lecturer@gmail.com"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                  />
                  {(authMode === 'register' || authMode === 'forgot') && (
                    <button type="button" className="btn-secondary auth-modal-code-button" onClick={handleSendOtp} disabled={sendingOtp}>
                      <MailCheck size={16} />
                      {sendingOtp ? 'Sending…' : otpSent ? 'Resend code' : 'Send code'}
                    </button>
                  )}
                </div>
              </label>

              {(authMode === 'register' || authMode === 'forgot') && (
                <label>
                  <span>6-digit email verification code</span>
                  <input
                    name="one-time-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    pattern="[0-9]{6}"
                    className="input-field"
                    placeholder="Enter the code sent to your email"
                    value={otpCode}
                    onChange={(event) => setOtpCode(event.target.value)}
                    required
                  />
                </label>
              )}

              <label>
                <span>{authMode === 'forgot' ? 'New password' : 'Password'}</span>
                <input
                  name="password"
                  type="password"
                  autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                  className="input-field"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
              </label>

              {authMode === 'login' && (
                <button type="button" className="auth-modal-forgot" onClick={() => switchAuthMode('forgot')}>
                  Forgot password?
                </button>
              )}

              <button type="submit" className="btn-primary auth-modal-submit" disabled={loading}>
                {loading
                  ? 'Please wait…'
                  : authMode === 'register'
                  ? 'Verify and create account'
                  : authMode === 'forgot'
                  ? 'Verify code and reset password'
                  : 'Log in'}
              </button>

              {authMode === 'forgot' && (
                <button type="button" className="btn-secondary" onClick={() => switchAuthMode('login')}>
                  Back to log in
                </button>
              )}
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
