import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, Download, FileText, Printer, Search, Users } from 'lucide-react';
import { apiRequest } from '../api';
import {
  downloadWithAuth, escapeHtml, formatRate, formatZambianDate, formatZambianTime, rateTone,
} from '../utils/format';

const STATUS_LABELS = {
  ATTENDED: 'Attended',
  ATTENDING: 'Attending',
  ABSENT: 'Absent',
  NOT_CHECKED_IN: 'Not checked in',
};

function RateBadge({ rate }) {
  return <span className={`workspace-rate is-${rateTone(rate)}`}>{formatRate(rate)}</span>;
}

function printCourseReport({ classInfo, roster, sessions }) {
  const win = window.open('', '_blank');
  if (!win) throw new Error('Allow pop-ups for this site to print or save the report as PDF.');
  const generated = `${formatZambianDate(new Date())} ${formatZambianTime(new Date())} CAT`;
  const studentRows = roster.students.map((s) => `
    <tr class="${s.atRisk ? 'risk' : ''}">
      <td>${escapeHtml(s.studentId)}</td><td>${escapeHtml(s.fullName)}</td>
      <td>${s.attended} / ${s.held}</td><td>${s.absent}</td><td>${s.missed}</td>
      <td><strong>${escapeHtml(formatRate(s.rate))}</strong>${s.atRisk ? ' ⚠' : ''}</td>
    </tr>`).join('');
  const sessionRows = (sessions || []).map((s) => `
    <tr><td>${escapeHtml(formatZambianDate(s.startedAt))}</td><td>${escapeHtml(formatZambianTime(s.startedAt))}</td>
    <td>${s.totalStudents}</td><td>${s.attendedCount}</td><td>${s.absentCount}</td><td>${s.durationMinutes} min</td></tr>`).join('');

  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8">
<title>${escapeHtml(classInfo.courseName)} attendance report</title>
<style>
  body { font: 13px/1.45 system-ui, -apple-system, Segoe UI, sans-serif; color: #172b4d; margin: 32px; }
  h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 26px 0 8px; }
  .meta { color: #5b6f8c; margin: 0 0 16px; }
  .kpis { display: flex; gap: 12px; margin: 14px 0; }
  .kpis div { border: 1px solid #dbe4f0; border-radius: 8px; padding: 8px 12px; }
  .kpis strong { display: block; font-size: 18px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #e3e9f2; }
  th { background: #f3f6fb; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }
  tr.risk td { background: #fff4f4; }
  .note { color: #5b6f8c; font-size: 11px; margin-top: 18px; }
  @media print { body { margin: 12mm; } .noprint { display: none; } }
</style></head><body>
<button class="noprint" id="print-report" type="button" style="float:right;padding:8px 14px">Print / Save as PDF</button>
<h1>${escapeHtml(classInfo.courseName)}</h1>
<p class="meta">${escapeHtml(classInfo.className)} · Year ${escapeHtml(classInfo.yearOfStudy)} · Generated ${escapeHtml(generated)}</p>
<div class="kpis">
  <div><strong>${escapeHtml(formatRate(roster.attendanceRate))}</strong>Course attendance</div>
  <div><strong>${roster.heldSessions}</strong>Sessions held</div>
  <div><strong>${roster.students.length}</strong>Students</div>
  <div><strong>${roster.students.filter((s) => s.atRisk).length}</strong>Below ${roster.threshold}%</div>
</div>
<h2>Students</h2>
<table><thead><tr><th>Student ID</th><th>Name</th><th>Attended</th><th>Absent</th><th>Not checked in</th><th>Attendance</th></tr></thead>
<tbody>${studentRows || '<tr><td colspan="6">No students yet.</td></tr>'}</tbody></table>
<h2>Sessions</h2>
<table><thead><tr><th>Date</th><th>Start (CAT)</th><th>Check-ins</th><th>Attended</th><th>Absent</th><th>Length</th></tr></thead>
<tbody>${sessionRows || '<tr><td colspan="6">No sessions yet.</td></tr>'}</tbody></table>
<p class="note">Attendance % counts sessions held since each student's first check-in. ⚠ marks students below ${roster.threshold}% after at least ${roster.minSessions} sessions.</p>
<script>setTimeout(function () { window.print(); }, 300);</script>
</body></html>`);
  win.document.close();
  // Attached from here because the security policy blocks inline onclick handlers.
  win.document.getElementById('print-report')?.addEventListener('click', () => win.print());
}

function StudentHistory({ token, classId, student, onBack }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    apiRequest(`/classes/${encodeURIComponent(classId)}/students/${encodeURIComponent(student.id)}/history`, {}, token)
      .then((result) => { if (!cancelled) setData(result); })
      .catch((err) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [token, classId, student.id]);

  return (
    <div className="workspace-student-history">
      <button type="button" className="workspace-text-button" onClick={onBack}><ArrowLeft size={16} />All students</button>
      <h3 className="workspace-detail-heading">{student.fullName} <small>{student.studentId}</small></h3>
      <div className="workspace-detail-metrics workspace-detail-metrics-compact">
        <div><strong><RateBadge rate={student.rate} /></strong><span>Attendance</span></div>
        <div><strong>{student.attended} / {student.held}</strong><span>Sessions attended</span></div>
        <div><strong>{student.absent + student.missed}</strong><span>Missed or absent</span></div>
      </div>
      {error && <p className="workspace-detail-error" role="alert">{error}</p>}
      {!data && !error && <div className="workspace-skeleton-list" aria-label="Loading history"><i /><i /><i /></div>}
      {data && (
        <div className="workspace-detail-list">
          {data.history.map((entry) => (
            <article className="workspace-detail-record" key={entry.sessionId}>
              <div className="workspace-detail-record-main">
                <strong>{formatZambianDate(entry.startedAt)}</strong>
                <span>Class started {formatZambianTime(entry.startedAt)}{entry.ended ? '' : ' · in progress'}</span>
                {entry.status !== 'NOT_CHECKED_IN' && (
                  <small>In {formatZambianTime(entry.checkInTime)} · Out {formatZambianTime(entry.checkOutTime)}{entry.manualLecturerEdit ? ' · marked by lecturer' : ''}</small>
                )}
              </div>
              <div className="workspace-detail-record-result">
                <span className={`badge badge-${entry.status === 'NOT_CHECKED_IN' ? 'missed' : entry.status.toLowerCase()}`}>{STATUS_LABELS[entry.status]}</span>
                {entry.status !== 'NOT_CHECKED_IN' && <strong>{entry.totalMinutesInRange} min in range</strong>}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export default function CourseStudents({ token, classInfo, sessions, focusStudentId = null }) {
  const [roster, setRoster] = useState(null);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [query, setQuery] = useState('');
  const [onlyAtRisk, setOnlyAtRisk] = useState(false);
  const [selected, setSelected] = useState(null);
  const [downloading, setDownloading] = useState('');

  useEffect(() => {
    let cancelled = false;
    setRoster(null);
    setError('');
    apiRequest(`/classes/${encodeURIComponent(classInfo.id)}/students`, {}, token)
      .then((data) => {
        if (cancelled) return;
        setRoster(data);
        if (focusStudentId) setSelected(data.students.find((s) => s.id === focusStudentId) || null);
      })
      .catch((err) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [token, classInfo.id, focusStudentId]);

  const visible = useMemo(() => {
    if (!roster) return [];
    const q = query.trim().toLowerCase();
    return roster.students.filter((s) => (!onlyAtRisk || s.atRisk) &&
      (!q || `${s.fullName} ${s.studentId}`.toLowerCase().includes(q)));
  }, [roster, query, onlyAtRisk]);

  async function exportCsv(type) {
    setActionError('');
    setDownloading(type);
    try {
      await downloadWithAuth(`/classes/${encodeURIComponent(classInfo.id)}/export.csv?type=${type}`, token, `${type}.csv`);
    } catch (err) { setActionError(err.message); }
    finally { setDownloading(''); }
  }

  function printReport() {
    setActionError('');
    try { printCourseReport({ classInfo, roster, sessions }); }
    catch (err) { setActionError(err.message); }
  }

  if (selected) {
    return <StudentHistory token={token} classId={classInfo.id} student={selected} onBack={() => setSelected(null)} />;
  }

  const atRiskCount = roster ? roster.students.filter((s) => s.atRisk).length : 0;

  return (
    <div className="workspace-course-students">
      <div className="workspace-export-bar">
        <span><FileText size={17} />Export</span>
        <button type="button" className="btn-secondary" disabled={!!downloading} onClick={() => exportCsv('records')}><Download size={15} />{downloading === 'records' ? 'Preparing…' : 'All check-ins (CSV)'}</button>
        <button type="button" className="btn-secondary" disabled={!!downloading} onClick={() => exportCsv('students')}><Download size={15} />{downloading === 'students' ? 'Preparing…' : 'Student summary (CSV)'}</button>
        <button type="button" className="btn-secondary" disabled={!roster} onClick={printReport}><Printer size={15} />Print / PDF</button>
      </div>
      {actionError && <p className="workspace-detail-error" role="alert">{actionError}</p>}

      <h3 className="workspace-detail-heading"><Users size={18} />Students</h3>
      {error && <p className="workspace-detail-error" role="alert">{error}</p>}
      {!roster && !error && <div className="workspace-skeleton-list" aria-label="Loading students"><i /><i /><i /><i /></div>}
      {roster && (
        roster.students.length === 0 ? (
          <div className="workspace-empty-inline">
            <Users size={22} />
            <strong>No students yet</strong>
            <p>Students appear here after they check in to this course, or when you mark them manually during a class.</p>
          </div>
        ) : (
          <>
            <div className="workspace-roster-tools">
              <label className="workspace-search"><Search size={17} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name or ID" aria-label="Search students" /></label>
              <label className="workspace-check">
                <input type="checkbox" checked={onlyAtRisk} onChange={(e) => setOnlyAtRisk(e.target.checked)} />
                Below {roster.threshold}% only ({atRiskCount})
              </label>
            </div>
            <div className="workspace-table-wrap">
              <table className="workspace-table workspace-roster-table">
                <thead><tr><th>Student</th><th>Attended</th><th>Missed</th><th>Attendance</th></tr></thead>
                <tbody>
                  {visible.length === 0 ? (
                    <tr><td colSpan="4" className="workspace-table-empty">No students match.</td></tr>
                  ) : visible.map((s) => (
                    <tr key={s.id} className="is-clickable" tabIndex={0} onClick={() => setSelected(s)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(s); } }}>
                      <td><strong>{s.fullName}</strong><small>{s.studentId}</small></td>
                      <td>{s.attended} / {s.held}</td>
                      <td>{s.absent + s.missed}</td>
                      <td><RateBadge rate={s.rate} />{s.atRisk && <AlertTriangle size={15} className="workspace-risk-icon" aria-label="Needs attention" />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="workspace-settings-note">Attendance counts sessions held since each student's first check-in. Select a student to see every session.</p>
          </>
        )
      )}
    </div>
  );
}
