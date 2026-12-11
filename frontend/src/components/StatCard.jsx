import React from 'react';
import { ArrowRight } from 'lucide-react';

export default function StatCard({ icon: Icon, title, value, note, tone, onClick, loading = false }) {
  if (loading) {
    return (
      <div className="workspace-stat workspace-stat-skeleton" aria-hidden="true">
        <span className="workspace-stat-heading"><span>{title}</span><span className={`workspace-stat-icon ${tone}`}><Icon size={22} /></span></span>
        <i className="workspace-skeleton-bar is-value" />
        <i className="workspace-skeleton-bar" />
      </div>
    );
  }
  return (
    <button type="button" className="workspace-stat workspace-stat-button" onClick={onClick} aria-label={`${title}: ${value}. ${note}. Open details.`}>
      <span className="workspace-stat-heading">
        <span>{title}</span>
        <span className={`workspace-stat-icon ${tone}`}><Icon size={22} /></span>
      </span>
      <strong className="workspace-stat-value">{value}</strong>
      <span className="workspace-stat-note">{note}</span>
      <span className="workspace-stat-hint">View details <ArrowRight size={15} /></span>
    </button>
  );
}
