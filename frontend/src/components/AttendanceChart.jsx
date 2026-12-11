import React, { useMemo } from 'react';
import { CalendarDays } from 'lucide-react';
import { bucketChartDays, chartGrouping, groupingText, niceMax } from '../utils/chart.js';

const RANGES = [[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [365, 'Last year']];
const RANGE_TEXT = { 7: 'last 7 days', 30: 'last 30 days', 90: 'last 90 days', 365: 'last 12 months' };

function plural(count, word) {
  return count + ' ' + word + (count === 1 ? '' : 's');
}

export default function AttendanceChart({ rangeDays, onRangeChange, chartDays, loading = false }) {
  const bars = useMemo(() => bucketChartDays(chartDays), [chartDays]);
  const grouping = chartGrouping(chartDays.length || rangeDays);
  const totals = bars.reduce((sum, bar) => ({
    checkIns: sum.checkIns + bar.checkIns,
    attended: sum.attended + bar.attended,
    sessions: sum.sessions + bar.sessions,
  }), { checkIns: 0, attended: 0, sessions: 0 });
  const rate = totals.checkIns ? Math.round((totals.attended / totals.checkIns) * 100) : null;
  const top = niceMax(Math.max(0, ...bars.map((bar) => bar.checkIns)));
  const mid = top / 2;
  const hasActivity = totals.checkIns > 0 || totals.sessions > 0;
  const showValues = bars.length <= 14;

  return (
    <section className="workspace-overview-panel attendance-chart" id="attendance-chart">
      <div className="workspace-overview-heading">
        <div>
          <h2>Attendance overview</h2>
          <p>{groupingText[grouping]}, {RANGE_TEXT[rangeDays] || 'selected period'}</p>
        </div>
        <select value={rangeDays} onChange={(event) => onRangeChange(Number(event.target.value))} aria-label="Date range">
          {RANGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>

      <div className="attendance-chart-stats">
        <div><strong>{loading ? '–' : totals.checkIns}</strong><span>Check-ins</span></div>
        <div><strong>{loading ? '–' : totals.attended}</strong><span>Attended</span></div>
        <div><strong>{loading || rate === null ? '–' : rate + '%'}</strong><span>Attendance rate</span></div>
        <div><strong>{loading ? '–' : totals.sessions}</strong><span>Sessions</span></div>
      </div>

      <div className="attendance-chart-legend" aria-hidden="true">
        <span><i className="is-attended" />Attended</span>
        <span><i className="is-absent" />Absent</span>
      </div>

      {loading ? (
        <div className="attendance-chart-plot is-loading" aria-label="Loading chart">
          <div className="attendance-chart-bars" style={{ gridTemplateColumns: 'repeat(7, 1fr)' }}>
            {Array.from({ length: 7 }, (_, i) => (
              <div className="attendance-chart-col" key={i}>
                <div className="attendance-chart-track"><i className="attendance-chart-shimmer" style={{ height: `${25 + ((i * 37) % 50)}%` }} /></div>
                <label>&nbsp;</label>
              </div>
            ))}
          </div>
        </div>
      ) : !hasActivity ? (
        <p className="workspace-chart-empty attendance-chart-empty"><CalendarDays size={18} />No classes in this period yet. Start a class and check-ins will appear here.</p>
      ) : (
        <div
          className={`attendance-chart-plot${bars.length > 7 ? ' is-crowded' : ''}`}
          role="img"
          aria-label={`${plural(totals.checkIns, 'check-in')} and ${totals.attended} attended in the ${RANGE_TEXT[rangeDays] || 'selected period'}`}
        >
          <div className="attendance-chart-grid" aria-hidden="true">
            <span style={{ bottom: '100%' }}><b>{top}</b></span>
            {Number.isInteger(mid) && <span style={{ bottom: '50%' }}><b>{mid}</b></span>}
            <span style={{ bottom: '0%' }}><b>0</b></span>
          </div>
          <div className="attendance-chart-bars" style={{ gridTemplateColumns: `repeat(${Math.max(1, bars.length)}, 1fr)` }}>
            {bars.map((bar, index) => (
              <div
                className={`attendance-chart-col${bars.length > 20 ? ' is-dense' : ''}${(bars.length - 1 - index) % 2 ? ' is-odd' : ''}`}
                key={bar.key}
                title={`${bar.title}: ${plural(bar.checkIns, 'check-in')}, ${bar.attended} attended, ${bar.absent} absent, ${plural(bar.sessions, 'session')}`}
              >
                <div className="attendance-chart-track">
                  {bar.checkIns > 0 && (
                    <div className="attendance-chart-stack" style={{ height: `${(bar.checkIns / top) * 100}%` }}>
                      {showValues && <em>{bar.checkIns}</em>}
                      {bar.absent > 0 && <i className="is-absent" style={{ flexGrow: bar.absent }} />}
                      {bar.attended > 0 && <i className="is-attended" style={{ flexGrow: bar.attended }} />}
                    </div>
                  )}
                </div>
                <label>{bar.showLabel ? bar.label : ''}</label>
              </div>
            ))}
          </div>
        </div>
      )}

    </section>
  );
}
