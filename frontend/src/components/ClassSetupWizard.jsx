import React, { useState } from 'react';
import { apiRequest } from '../api';

export default function ClassSetupWizard({ token, existingCount, editingClass = null, onComplete }) {
  const [stepCount, setStepCount] = useState(existingCount);
  const [className, setClassName] = useState(editingClass?.className || '');
  const [yearOfStudy, setYearOfStudy] = useState(String(editingClass?.yearOfStudy || '1'));
  const [courseName, setCourseName] = useState(editingClass?.courseName || '');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const currentClassNumber = stepCount + 1;

  async function handleAddClass(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await apiRequest(
        editingClass ? `/classes/${editingClass.id}` : '/classes',
        {
          method: editingClass ? 'PUT' : 'POST',
          body: JSON.stringify({ className, yearOfStudy, courseName }),
        },
        token
      );
      if (editingClass) {
        onComplete();
        return;
      }
      const nextCount = stepCount + 1;
      setStepCount(nextCount);
      setClassName('');
      setYearOfStudy('1');
      setCourseName('');
      if (nextCount >= 5) {
        onComplete();
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="glass-card" style={{ maxWidth: '520px', margin: '32px auto', padding: '28px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
        <span className="badge badge-attending">{editingClass ? 'Course details' : `Class ${currentClassNumber} of 5 Max`}</span>
        {!editingClass && <span style={{ fontSize: '0.85rem', color: 'var(--fg-blue-39)' }}>{5 - stepCount} slots left</span>}
      </div>

      <h2 style={{ margin: '0 0 8px', color: 'var(--fg-blue-30)' }}>
        {editingClass ? 'Edit course' : `Register Class #${currentClassNumber}`}
      </h2>
      <p style={{ margin: '0 0 20px', color: 'var(--fg-blue-38)', fontSize: '0.92rem' }}>
        {editingClass ? 'Update the course name, class group, or year. Existing attendance records will stay attached to this course.' : 'Enter the class details you teach or administer. You can register up to 5 classes total.'}
      </p>

      {error && (
        <div role="alert" style={{ background: 'var(--bg-red-94)', color: 'var(--fg-red-40)', padding: '10px', borderRadius: '8px', marginBottom: '14px' }}>
          {error}
        </div>
      )}

      <form onSubmit={handleAddClass} style={{ display: 'grid', gap: '14px' }}>
        <div>
          <label style={{ display: 'block', fontWeight: 600, marginBottom: '6px', fontSize: '0.88rem' }}>
            Class Name (e.g., 3rd Years, 2nd Years)
          </label>
          <input
            className="input-field"
            placeholder="e.g., 3rd Years"
            value={className}
            onChange={(e) => setClassName(e.target.value)}
            required
          />
        </div>

        <div>
          <label style={{ display: 'block', fontWeight: 600, marginBottom: '6px', fontSize: '0.88rem' }}>
            Year of Study
          </label>
          <select
            className="input-field"
            value={yearOfStudy}
            onChange={(e) => setYearOfStudy(e.target.value)}
          >
            <option value="1">Year 1</option>
            <option value="2">Year 2</option>
            <option value="3">Year 3</option>
            <option value="4">Year 4</option>
            <option value="5">Year 5</option>
          </select>
        </div>

        <div>
          <label style={{ display: 'block', fontWeight: 600, marginBottom: '6px', fontSize: '0.88rem' }}>
            Course Name (e.g., Special Education, Computer Science)
          </label>
          <input
            className="input-field"
            placeholder="e.g., Computer Science"
            value={courseName}
            onChange={(e) => setCourseName(e.target.value)}
            required
          />
        </div>

        <div style={{ display: 'flex', gap: '10px', marginTop: '6px' }}>
          <button type="submit" className="btn-primary" style={{ flex: 1 }} disabled={loading}>
            {loading ? 'Saving...' : editingClass ? 'Save changes' : currentClassNumber < 5 ? 'Save & Add Next Class' : 'Save Final Class & Finish'}
          </button>
          {editingClass ? (
            <button type="button" className="btn-secondary" onClick={onComplete}>Cancel</button>
          ) : stepCount > 0 && (
            <button type="button" className="btn-secondary" onClick={onComplete}>
              Done ({stepCount} Saved)
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
