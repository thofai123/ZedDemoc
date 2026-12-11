import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { apiRequest } from '../api';
import Modal from './Modal';

export default function DeleteCourseModal({ token, course, onDeleted, onClose }) {
  const [typed, setTyped] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const matches = typed.trim().toLowerCase() === course.courseName.trim().toLowerCase();

  async function handleDelete(event) {
    event.preventDefault();
    if (!matches) return;
    setDeleting(true);
    setError('');
    try {
      const result = await apiRequest(`/classes/${encodeURIComponent(course.id)}`, { method: 'DELETE' }, token);
      onDeleted(result.message);
    } catch (err) {
      setError(err.message);
      setDeleting(false);
    }
  }

  const sessions = course._count?.sessions || 0;

  return (
    <Modal title="Delete course" onClose={onClose}>
      <form onSubmit={handleDelete} className="workspace-delete-form">
        <p className="workspace-modal-copy">
          This permanently deletes <strong>{course.courseName}</strong> ({course.className})
          {sessions ? <>, its <strong>{sessions} recorded session{sessions === 1 ? '' : 's'}</strong>, every attendance record and the downloadable archives</> : ''}.
          {' '}It can’t be undone.
        </p>
        {sessions > 0 && <p className="workspace-settings-note">Tip: export the CSV from the course’s insights first if you need to keep the records.</p>}
        <label>
          <span>Type the course name to confirm</span>
          <input className="input-field" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={course.courseName} autoFocus />
        </label>
        {error && <p className="workspace-detail-error" role="alert">{error}</p>}
        <div className="workspace-settings-actions">
          <button type="submit" className="workspace-danger-button workspace-danger-solid" disabled={!matches || deleting}><Trash2 size={16} />{deleting ? 'Deleting…' : 'Delete course'}</button>
          <button type="button" className="workspace-text-button" onClick={onClose}>Keep it</button>
        </div>
      </form>
    </Modal>
  );
}
