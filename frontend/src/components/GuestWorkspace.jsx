import React, { useState } from 'react';
import {
  Archive,
  ArrowRight,
  Bell,
  BookOpen,
  CalendarDays,
  ChartNoAxesCombined,
  ChevronRight,
  Clock3,
  GraduationCap,
  LayoutDashboard,
  Menu,
  Play,
  Plus,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
} from 'lucide-react';

const sampleCourses = [
  { code: 'CSC 101', title: 'Introduction to Computing', department: 'Computer Science', year: 1, color: '#3478f6' },
  { code: 'MAT 201', title: 'Business Mathematics', department: 'Business Administration', year: 2, color: '#8b50f6' },
  { code: 'ECN 102', title: 'Principles of Economics', department: 'Economics & Finance', year: 1, color: '#00b8a3' },
  { code: 'COM 101', title: 'Communication Skills', department: 'Development Studies', year: 1, color: '#f49a00' },
];

const navigation = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'courses', label: 'My courses', icon: BookOpen },
  { id: 'live-classroom', label: 'Live session', icon: Users },
  { id: 'recent-sessions', label: 'Session archives', icon: Archive },
  { id: 'attendance-overview', label: 'Attendance insights', icon: ChartNoAxesCombined },
];

function StatCard({ icon: Icon, title, value, note, tone }) {
  return (
    <article className="workspace-stat">
      <div className="workspace-stat-heading">
        <span>{title}</span>
        <span className={`workspace-stat-icon ${tone}`}><Icon size={22} /></span>
      </div>
      <strong className="workspace-stat-value">{value}</strong>
      <span className="workspace-stat-note">{note}</span>
    </article>
  );
}

function CourseCard({ course, onStartClass }) {
  return (
    <article className="workspace-course" style={{ '--course-accent': course.color }}>
      <div className="workspace-course-top">
        <span className="workspace-course-icon"><BookOpen size={30} /></span>
        <span className="workspace-course-code">{course.code}</span>
      </div>
      <h3>{course.title}</h3>
      <p className="workspace-course-meta">
        {course.department}<span>•</span>Year {course.year}
      </p>
      <div className="workspace-course-sessions">
        <span><CalendarDays size={19} />0 sessions recorded</span>
        <span>Sample course</span>
      </div>
      <div className="workspace-course-footer">
        <span><i />Ready for your next class</span>
        <button type="button" onClick={onStartClass}>Start class <ArrowRight size={19} /></button>
      </div>
    </article>
  );
}

export default function GuestWorkspace({ onLogin, onRegister }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [sortByYear, setSortByYear] = useState(false);
  const [activeSection, setActiveSection] = useState('overview');
  const [notice, setNotice] = useState('');
  const [period, setPeriod] = useState(7);

  const today = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Africa/Lusaka',
  }).format(new Date());

  const courses = sampleCourses
    .filter((course) => `${course.code} ${course.title} ${course.department}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => sortByYear ? a.year - b.year : a.code.localeCompare(b.code));

  function visitSection(id) {
    setActiveSection(id);
    setMenuOpen(false);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    <div className="workspace-app">
      <header className="workspace-topbar">
        <div className="workspace-topbar-left">
          <button
            type="button"
            className="workspace-icon-button"
            aria-label="Open navigation"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
          >
            <Menu size={25} />
          </button>
          <span>Workspace</span><ChevronRight size={18} className="workspace-crumb-chevron" />
          <strong>Overview</strong>
        </div>
        <div className="workspace-topbar-right">
          <span className="workspace-date"><CalendarDays size={21} />{today}</span>
          <span className="workspace-topbar-divider" />
          <button type="button" className="workspace-icon-button" aria-label="Notifications">
            <Bell size={23} />
          </button>
          <button type="button" className="workspace-login" onClick={onLogin}>Log in / Register</button>
        </div>
      </header>

      {menuOpen && <button type="button" className="workspace-backdrop" aria-label="Close navigation" onClick={() => setMenuOpen(false)} />}
      <aside className={`workspace-sidebar ${menuOpen ? 'is-open' : ''}`} aria-hidden={!menuOpen}>
        <div className="workspace-sidebar-brand">
          <span><GraduationCap size={25} /></span>
          <strong>ZED<span>CLASS</span></strong>
          <button type="button" className="workspace-icon-button workspace-close-menu" aria-label="Close navigation" onClick={() => setMenuOpen(false)}><X size={21} /></button>
        </div>
        <p className="workspace-sidebar-label">WORKSPACE</p>
        <nav>
          {navigation.map(({ id, label, icon: Icon }) => (
            <button
              type="button"
              key={id}
              className={`workspace-nav-item ${activeSection === id ? 'is-active' : ''}`}
              onClick={() => visitSection(id)}
            >
              <Icon size={22} /><span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="workspace-sidebar-note">
          <span><ShieldCheck size={22} /></span>
          <strong>More teaching. Less admin.</strong>
          <p>A simpler way to keep every student accounted for.</p>
          <button type="button" onClick={onRegister}>Get started free <ArrowRight size={16} /></button>
        </div>
      </aside>

      <main className="workspace-main" id="overview">
        {notice && <div className="workspace-notice" role="status">{notice}<button type="button" aria-label="Dismiss message" onClick={() => setNotice("")}><X size={16} /></button></div>}
        <section className="workspace-hero">
          <div>
            <p className="workspace-eyebrow"><i />A LITTLE LESS ADMIN. A LOT MORE TEACHING.</p>
            <h1>Your classroom. Connected.</h1>
            <p className="workspace-hero-copy">Every course, every student, every session. All in one place.</p>
          </div>
          <button type="button" className="workspace-primary-button" onClick={() => setNotice("Use Log in / Register to create a course in your lecturer workspace.")}><Plus size={22} />Add course</button>
        </section>

        <section className="workspace-sample-banner">
          <Sparkles size={22} />
          <span>You’re exploring a sample workspace. Create an account to make it yours.</span>
          <button type="button" onClick={onRegister}>Get started free <ArrowRight size={20} /></button>
        </section>

        <section className="workspace-stats" aria-label="Workspace summary">
          <StatCard icon={BookOpen} title="My courses" value="04" note="1 course slot available" tone="blue" />
          <StatCard icon={CalendarDays} title="Sessions held" value="00" note="Across all your courses" tone="purple" />
          <StatCard icon={Users} title="Student check-ins" value="00" note="Every attendance, accounted for" tone="teal" />
          <StatCard icon={ChartNoAxesCombined} title="Average attendance" value="00" note="Students per session" tone="amber" />
        </section>

        <section className="workspace-section" id="courses">
          <div className="workspace-section-heading">
            <div><h2>My courses <span>4 / 5</span></h2></div>
            <div className="workspace-course-tools">
              <label className="workspace-search">
                <Search size={20} />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search courses..." aria-label="Search courses" />
              </label>
              <button type="button" className="workspace-filter-button" aria-label="Change course sorting" onClick={() => setSortByYear((value) => !value)}><SlidersHorizontal size={21} /></button>
            </div>
          </div>
          <div className="workspace-course-grid">
            {courses.map((course) => <CourseCard key={course.code} course={course} onStartClass={() => { visitSection("live-classroom"); setNotice("Log in from the top bar to start a live class."); }} />)}
            {courses.length === 0 && <p className="workspace-no-results">No courses match that search.</p>}
          </div>
          <button type="button" className="workspace-add-course-tile" onClick={() => setNotice("Use Log in / Register to create a course in your lecturer workspace.")}>
            <span><Plus size={25} /></span>
            <strong>Make room for another course</strong>
            <small>1 of 5 course slots available</small>
          </button>
        </section>

        <section className="workspace-live-panel" id="live-classroom">
          <div className="workspace-panel-heading"><h2>Live classroom</h2><i /></div>
          <div className="workspace-live-empty">
            <div className="workspace-classroom-art">
              <div className="workspace-paper"><i /><i /><i /><span /><span /><span /></div>
              <span className="workspace-play"><Play size={21} fill="currentColor" /></span>
            </div>
            <h3>Your classroom is ready</h3>
            <p>Start a class to generate a QR code and watch attendance come to life.</p>
            <button type="button" className="workspace-primary-button workspace-start-button" onClick={() => setNotice("Log in from the top bar to start a live class.")}><Play size={19} />Start a class</button>
            <div className="workspace-session-rules"><span><Clock3 size={18} />120-minute sessions</span><i>·</i><span><ShieldCheck size={18} />100m range</span></div>
          </div>
        </section>

        <section className="workspace-insights" id="attendance-intelligence">
          <Sparkles size={27} />
          <p className="workspace-insights-label">ATTENDANCE INTELLIGENCE</p>
          <h2>Your records have a story.</h2>
          <p>Find patterns, explore totals, and understand your class at a glance.</p>
          <button type="button" onClick={() => visitSection("attendance-overview")}>Explore insights <ArrowRight size={20} /></button>
        </section>

        <section className="workspace-overview-panel" id="attendance-overview">
          <div className="workspace-overview-heading">
            <div><h2>Attendance overview</h2><p>A little perspective on your teaching week</p></div>
            <button type="button" onClick={() => setPeriod((days) => days === 7 ? 30 : 7)}>Last {period} days <ChevronRight size={18} /></button>
          </div>
          <div className="workspace-chart-summary"><strong>0</strong><span>student check-ins</span><span className="workspace-legend"><i />Attendance</span></div>
          <div className="workspace-chart">
            {['Thu', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed'].map((day) => (
              <div className="workspace-chart-day" key={day}><span /><label>{day}</label></div>
            ))}
          </div>
          <p className="workspace-chart-empty">Your attendance story begins with your first session.</p>
        </section>

        <section className="workspace-recent-panel" id="recent-sessions">
          <div className="workspace-panel-heading"><h2>Recent sessions</h2><button type="button" aria-label="View session archives" onClick={() => setNotice("Completed session archives will appear here after your first class.")}><ArrowRight size={21} /></button></div>
          <div className="workspace-recent-empty">
            <span><Archive size={27} /></span>
            <h3>A fresh start</h3>
            <p>Completed sessions will appear here, neatly filed for you.</p>
          </div>
        </section>
      </main>

      <button type="button" className="workspace-help" aria-label="Get help" onClick={() => setNotice("Use the top bar to log in or register, then manage courses and attendance from your workspace.")}>?</button>
    </div>
  );
}
