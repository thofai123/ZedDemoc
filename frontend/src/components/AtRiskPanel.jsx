import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2 } from 'lucide-react';
import { apiRequest } from '../api';
import { formatRate, rateTone } from '../utils/format';

const PREVIEW_COUNT = 6;

/** Students below the attendance threshold across all courses. Refreshes when `refreshKey` changes. */
export default function AtRiskPanel({ token, refreshKey, onOpenStudent }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiRequest('/classes/at-risk', {}, token)
      .then((result) => { if (!cancelled) { setData(result); setError(''); } })
      .catch((err) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [token, refreshKey]);

  const students = data?.students || [];
  const shown = expanded ? students : students.slice(0, PREVIEW_COUNT);

  return (
    <section className="workspace-recent-panel workspace-risk-panel" id="at-risk">
      <div className="workspace-panel-heading">
        <div>
          <h2>Students needing attention</h2>
          <p>{data ? `Below ${data.threshold}% attendance after at least ${data.minSessions} sessions` : 'Attendance below your threshold'}</p>
        </div>
        {data && <span>{students.length} student{students.length === 1 ? '' : 's'}</span>}
      </div>
      {error && <p className="workspace-detail-error" role="alert">{error}</p>}
      {!data && !error && <div className="workspace-skeleton-list" aria-label="Loading"><i /><i /><i /></div>}
      {data && students.length === 0 && (
        <div className="workspace-recent-empty">
          <span><CheckCircle2 size={26} /></span>
          <h3>Everyone is on track</h3>
          <p>Students who fall below {data.threshold}% attendance will be listed here so you can follow up early.</p>
        </div>
      )}
      {students.length > 0 && (
        <>
          <div className="workspace-risk-list">
            {shown.map((s) => (
              <button type="button" className="workspace-risk-item" key={`${s.classId}-${s.id}`} onClick={() => onOpenStudent(s)}>
                <span className="workspace-risk-badge"><AlertTriangle size={18} /></span>
                <span className="workspace-risk-main">
                  <strong>{s.fullName}</strong>
                  <small>{s.studentId} · {s.courseName}</small>
                </span>
                <span className="workspace-risk-stats">
                  <span className={`workspace-rate is-${rateTone(s.rate)}`}>{formatRate(s.rate)}</span>
                  <small>{s.attended} of {s.held} sessions</small>
                </span>
                <ArrowRight size={17} />
              </button>
            ))}
          </div>
          {students.length > PREVIEW_COUNT && (
            <button type="button" className="workspace-text-button" onClick={() => setExpanded((v) => !v)}>
              {expanded ? 'Show fewer' : `Show all ${students.length}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}
