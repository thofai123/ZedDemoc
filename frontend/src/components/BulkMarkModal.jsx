import React, { useEffect, useMemo, useState } from 'react';
import { CheckSquare, Search, Users } from 'lucide-react';
import { apiRequest } from '../api';
import Modal from './Modal';

const STATUS_LABEL = { ATTENDED: 'Attended', ATTENDING: 'Attending', ABSENT: 'Absent' };

/**
 * Mark several students at once during a live class. The list is everyone who has
 * attended this course before, plus anyone already checked in to the current session.
 */
export default function BulkMarkModal({ token, session, liveRecords, onSubmit, onClose }) {
  const [roster, setRoster] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [status, setStatus] = useState('ATTENDED');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiRequest(`/classes/${encodeURIComponent(session.class.id || session.classId)}/students`, {}, token)
      .then((data) => { if (!cancelled) setRoster(data.students); })
      .catch((err) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [token, session.id]);

  const people = useMemo(() => {
    const liveByStudentId = new Map(liveRecords.map((r) => [r.student?.studentId, r]));
    const map = new Map();
    for (const s of roster || []) {
      map.set(s.studentId, { studentId: s.studentId, fullName: s.fullName, current: liveByStudentId.get(s.studentId)?.status || null });
    }
    for (const r of liveRecords) {
      const id = r.student?.studentId;
      if (id && !map.has(id)) map.set(id, { studentId: id, fullName: r.student.fullName, current: r.status });
    }
    return [...map.values()].sort((a, b) => (a.current ? 1 : 0) - (b.current ? 1 : 0) || a.fullName.localeCompare(b.fullName));
  }, [roster, liveRecords]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? people.filter((p) => `${p.fullName} ${p.studentId}`.toLowerCase().includes(q)) : people;
  }, [people, query]);

  function toggle(studentId) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId); else next.add(studentId);
      return next;
    });
  }

  function selectWhere(predicate) {
    setSelectedIds(new Set(visible.filter(predicate).map((p) => p.studentId)));
  }

  async function handleSave() {
    const marks = people
      .filter((p) => selectedIds.has(p.studentId))
      .map(({ studentId, fullName }) => ({ studentId, fullName, status }));
    if (!marks.length) return;
    setSaving(true);
    setError('');
    try {
      await onSubmit(marks);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const notCheckedIn = people.filter((p) => !p.current).length;

  return (
    <Modal title="Mark students from class list" onClose={onClose} wide>
      <p className="workspace-modal-copy">
        Everyone who has attended {session.class.courseName} before. Tick the students to update, choose a status, then save.
      </p>
      {error && <p className="workspace-detail-error" role="alert">{error}</p>}
      {!roster && !error && <div className="workspace-skeleton-list" aria-label="Loading class list"><i /><i /><i /><i /></div>}
      {roster && people.length === 0 && (
        <div className="workspace-empty-inline">
          <Users size={22} />
          <strong>No class list yet</strong>
          <p>The list builds up as students check in. For now, use the single-student form below the live table.</p>
        </div>
      )}
      {roster && people.length > 0 && (
        <>
          <div className="workspace-roster-tools">
            <label className="workspace-search"><Search size={17} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name or ID" aria-label="Search class list" /></label>
            <div className="workspace-chip-row">
              <button type="button" className="workspace-chip" onClick={() => selectWhere((p) => !p.current)}>Not checked in ({notCheckedIn})</button>
              <button type="button" className="workspace-chip" onClick={() => selectWhere(() => true)}>All</button>
              <button type="button" className="workspace-chip" onClick={() => setSelectedIds(new Set())}>None</button>
            </div>
          </div>
          <div className="workspace-bulk-list" role="group" aria-label="Students">
            {visible.map((p) => (
              <label key={p.studentId} className={`workspace-bulk-row ${selectedIds.has(p.studentId) ? 'is-selected' : ''}`}>
                <input type="checkbox" checked={selectedIds.has(p.studentId)} onChange={() => toggle(p.studentId)} />
                <span><strong>{p.fullName}</strong><small>{p.studentId}</small></span>
                {p.current
                  ? <span className={`badge badge-${p.current.toLowerCase()}`}>{STATUS_LABEL[p.current]}</span>
                  : <span className="badge badge-missed">Not checked in</span>}
              </label>
            ))}
          </div>
          <div className="workspace-bulk-footer">
            <div className="workspace-segmented" role="radiogroup" aria-label="Status to apply">
              {['ATTENDED', 'ABSENT'].map((value) => (
                <button type="button" key={value} role="radio" aria-checked={status === value}
                  className={status === value ? 'is-selected' : ''} onClick={() => setStatus(value)}>
                  Mark {STATUS_LABEL[value].toLowerCase()}
                </button>
              ))}
            </div>
            <button type="button" className="workspace-primary-button" disabled={!selectedIds.size || saving} onClick={handleSave}>
              <CheckSquare size={18} />{saving ? 'Saving…' : `Save ${selectedIds.size || ''} ${selectedIds.size === 1 ? 'student' : 'students'}`}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
