import React, { useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Check,
  Eye,
  EyeOff,
  GraduationCap,
  MailCheck,
  MapPin,
  QrCode,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';

const exampleBars = [
  { day: 'Mon', height: 48 },
  { day: 'Tue', height: 76 },
  { day: 'Wed', height: 58 },
  { day: 'Thu', height: 92 },
  { day: 'Fri', height: 83 },
];

export default function LecturerLanding({
  authMode,
  onModeChange,
  fullName,
  setFullName,
  email,
  setEmail,
  password,
  setPassword,
  confirmPassword,
  setConfirmPassword,
  otpCode,
  setOtpCode,
  otpSent,
  sendingOtp,
  onSendOtp,
  onSubmit,
  error,
  infoMsg,
  loading,
}) {
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const isRegister = authMode === 'register';
  const isForgot = authMode === 'forgot';

  return (
    <div className="landing-shell">
      <header className="landing-header">
        <a className="landing-brand" href="/" aria-label="ZEDCLASS home">
          <span className="landing-brand-mark"><GraduationCap size={25} /></span>
          <strong>ZED<span>CLASS</span></strong>
        </a>
        <span className="landing-role">/ &nbsp; LECTURER</span>
        <p className="landing-header-tagline">A little less admin. A lot more teaching.</p>
        <p className="landing-header-location">Made for Zambian classrooms</p>
      </header>

      <main className="landing-main">
        <section className="landing-story">
          <p className="landing-eyebrow"><i /> TEACH MORE. TRACK LESS.</p>
          <h1>Every class.<br />Every student.<br /><span>Accounted for.</span></h1>
          <p className="landing-intro">
            Simple attendance for the way you teach.{" "}<br className="landing-wide-break" />{" "}
            Start a session, share a QR, and let your class check in.
          </p>

          <article className="landing-attendance-card">
            <div className="landing-card-title-row">
              <div>
                <p className="landing-card-kicker"><BarChart3 size={17} /> SAMPLE WEEK</p>
                <h2>A clearer picture of every class</h2>
              </div>
              <span className="landing-sample-badge">Example data</span>
            </div>
            <div className="landing-chart-content">
              <div className="landing-average">
                <strong>92%</strong>
                <span>average attendance</span>
                <small><span>↗</span> Sample attendance trend</small>
              </div>
              <div className="landing-bars" aria-label="Illustrative attendance chart for Monday to Friday">
                {exampleBars.map(({ day, height }) => (
                  <div className="landing-bar-column" key={day}>
                    <div className="landing-bar-track">
                      <span className={day === 'Thu' ? 'is-highlighted' : ''} style={{ height: height + '%' }} />
                    </div>
                    <label>{day}</label>
                  </div>
                ))}
              </div>
            </div>
          </article>

          <div className="landing-benefits">
            <span><QrCode size={19} /> QR class check-in</span>
            <span><MapPin size={19} /> Adjustable attendance range</span>
            <span><Sparkles size={19} /> Clear attendance insights</span>
          </div>
        </section>

        <aside className="landing-auth-panel">
          <div className="landing-auth-card">
            <div className="landing-auth-heading">
              <span className="landing-panel-eyebrow">LECTURER WORKSPACE</span>
              <h2>{isRegister ? 'Your next class starts here.' : isForgot ? 'Reset your password.' : 'Welcome back.'}</h2>
              <p>{isRegister ? 'Create your free ZEDCLASS account.' : isForgot ? 'Verify your email to set a new password.' : 'Log in to continue to your lecturer workspace.'}</p>
            </div>

            <div className="landing-auth-tabs" role="tablist" aria-label="Lecturer account options">
              <button type="button" role="tab" aria-selected={isRegister} className={isRegister ? 'is-active' : ''} onClick={() => onModeChange('register')}>Create account</button>
              <button type="button" role="tab" aria-selected={authMode === 'login'} className={authMode === 'login' ? 'is-active' : ''} onClick={() => onModeChange('login')}>Log in</button>
            </div>

            {error && <div className="landing-form-alert landing-form-error" role="alert">{error}</div>}
            {infoMsg && <div className="landing-form-alert landing-form-success" role="status">{infoMsg}</div>}

            <form key={authMode} className="landing-form" name={`lecturer-${authMode}`} onSubmit={onSubmit} autoComplete="on">
              {isRegister && (
                <label className="landing-field">
                  <span>Full name</span>
                  <input name="name" type="text" autoComplete="name" placeholder="Your full name" value={fullName} onChange={(event) => setFullName(event.target.value)} required />
                </label>
              )}

              <label className="landing-field">
                <span>Email address</span>
                <div className="landing-email-row">
                  <input name="username" type="email" autoComplete="username" placeholder="you@gmail.com" value={email} onChange={(event) => setEmail(event.target.value)} required />
                  {(isRegister || isForgot) && (
                    <button type="button" className="landing-send-code" onClick={onSendOtp} disabled={sendingOtp}>
                      <MailCheck size={16} />
                      {sendingOtp ? 'Sending…' : otpSent ? 'Resend code' : 'Send code'}
                    </button>
                  )}
                </div>
                <small>Gmail, Outlook or Yahoo addresses only.</small>
              </label>

              {(isRegister || isForgot) && otpSent && (
                <label className="landing-field">
                  <span>Email verification code</span>
                  <input name="one-time-code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" placeholder="Enter your 6-digit code" value={otpCode} onChange={(event) => setOtpCode(event.target.value)} required />
                </label>
              )}

              <label className="landing-field">
                <span>{isForgot ? 'New password' : isRegister ? 'Create password' : 'Password'}</span>
                <div className="landing-password-wrap">
                  <input name="password" type={showPassword ? 'text' : 'password'} autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} placeholder="At least 8 characters" value={password} onChange={(event) => setPassword(event.target.value)} minLength={isRegister || isForgot ? 8 : undefined} required />
                  <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword((value) => !value)}>
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    <span>{showPassword ? 'Hide' : 'Show'}</span>
                  </button>
                </div>
                {(isRegister || isForgot) && <small>At least 8 characters, with a number and a symbol.</small>}
              </label>

              {isRegister && (
                <label className="landing-field">
                  <span>Confirm password</span>
                  <div className="landing-password-wrap">
                    <input name="confirm-password" type={showConfirmPassword ? 'text' : 'password'} autoComplete="new-password" placeholder="Enter your password again" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} minLength={isRegister || isForgot ? 8 : undefined} required />
                    <button type="button" aria-label={showConfirmPassword ? 'Hide confirmation' : 'Show confirmation'} onClick={() => setShowConfirmPassword((value) => !value)}>
                      {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                      <span>{showConfirmPassword ? 'Hide' : 'Show'}</span>
                    </button>
                  </div>
                </label>
              )}

              {authMode === 'login' && (
                <button type="button" className="landing-forgot-link" onClick={() => onModeChange('forgot')}>Forgot password?</button>
              )}

              <button type="submit" className="landing-submit" disabled={loading}>
                {loading ? 'Please wait…' : isRegister ? <>Create account <ArrowRight size={19} /></> : isForgot ? <>Reset password <ArrowRight size={19} /></> : <>Log in <ArrowRight size={19} /></>}
              </button>
            </form>

            <p className="landing-terms">
              <ShieldCheck size={15} />
              {isRegister ? 'Your class data stays in your lecturer workspace.' : 'Secure access to your courses and attendance records.'}
            </p>
            {isForgot ? (
              <button type="button" className="landing-switch-link" onClick={() => onModeChange('login')}>Back to log in</button>
            ) : (
              <p className="landing-switch">
                {isRegister ? 'Already registered?' : 'New to ZEDCLASS?'}
                <button type="button" onClick={() => onModeChange(isRegister ? 'login' : 'register')}>
                  {isRegister ? 'Log in' : 'Create account'}
                </button>
              </p>
            )}
            <div className="landing-trust-note"><Check size={16} /> Built for lecturers. Designed for Zambia.</div>
          </div>

          <div className="landing-feature-note">
            <Users size={19} />
            <span>One simple view for your courses, live sessions, and attendance.</span>
          </div>
        </aside>
      </main>
    </div>
  );
}