import React from 'react';
import { CalendarDays } from 'lucide-react';

const RANGES = [[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [365, 'Last year']];

export default function AttendanceChart({ rangeDays, onRangeChange, totalCheckIns, chartDays, loading = false }) {
  const chartMax = Math.max(1, ...chartDays.map((day) => day.checkIns || 0));
  const hasActivity = chartDays.some((day) => day.checkIns > 0 || day.sessions > 0);
  // Long ranges have too many bars to label every one; show roughly 7 labels.
  const labelEvery = Math.max(1, Math.ceil(chartDays.length / 7));

  return (
    <section className="workspace-overview-panel" id="attendance-chart">
      <div className="workspace-overview-heading">
        <div><h2>Attendance overview</h2><p>Check-ins during your teaching week</p></div>
        <select value={rangeDays} onChange={(event) => onRangeChange(Number(event.target.value))} aria-label="Date range">
          {RANGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      <div className="workspace-chart-summary"><strong>{loading ? '–' : totalCheckIns}</strong><span>student check-ins</span><span className="workspace-legend"><i />Attendance</span></div>
      {loading ? (
        <div className="workspace-chart workspace-chart-skeleton" aria-label="Loading chart">
          {Array.from({ length: 7 }, (_, i) => <i key={i} style={{ height: `${25 + ((i * 37) % 50)}%` }} />)}
        </div>
      ) : (
        <div className="workspace-chart workspace-live-chart">
          {chartDays.map((day, index) => (
            <div className="workspace-chart-day" key={day.date} title={`${day.date}: ${day.checkIns} check-ins · ${day.sessions} sessions`}>
              <span style={{ height: `${Math.max(5, ((day.checkIns || 0) / chartMax) * 78)}%` }} />
              <label>{index % labelEvery === 0 ? day.label : ''}</label>
            </div>
          ))}
        </div>
      )}
      {!loading && !hasActivity && (
        <p className="workspace-chart-empty"><CalendarDays size={16} />No classes in this period yet. Start a class and check-ins will appear here.</p>
      )}
    </section>
  );
}
