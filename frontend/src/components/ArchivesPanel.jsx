import React, { useMemo } from 'react';
import { Archive, Download } from 'lucide-react';
import { formatZambianDate, formatZambianTime, zambiaDateKey } from '../utils/format';

export default function ArchivesPanel({ archives, onDownload, loading = false }) {
  const groups = useMemo(() => {
    const sorted = [...archives].sort((a, b) => {
      const startA = new Date(a.session?.startedAt || a.createdAt).getTime();
      const startB = new Date(b.session?.startedAt || b.createdAt).getTime();
      return startB - startA || (a.session?.class?.courseName || '').localeCompare(b.session?.class?.courseName || '');
    });
    const byDay = new Map();
    for (const archive of sorted) {
      const startedAt = archive.session?.startedAt || archive.createdAt;
      const key = zambiaDateKey(startedAt);
      if (!byDay.has(key)) byDay.set(key, { dateKey: key, label: formatZambianDate(startedAt), archives: [] });
      byDay.get(key).archives.push(archive);
    }
    return Array.from(byDay.values());
  }, [archives]);

  return (
    <section className="workspace-recent-panel" id="recent-sessions">
      <div className="workspace-panel-heading"><div><h2>Session archives</h2><p>Completed sessions, filed by date and course</p></div><span>{loading ? '…' : `${archives.length} saved`}</span></div>
      {loading ? (
        <div className="workspace-archive-list"><div className="workspace-skeleton-list" aria-label="Loading archives"><i /><i /></div></div>
      ) : archives.length === 0 ? (
        <div className="workspace-recent-empty"><span><Archive size={26} /></span><h3>No archived sessions yet</h3><p>When you tap “End &amp; archive” on a live class, a downloadable ZIP of its attendance is saved here.</p></div>
      ) : (
        <div className="workspace-archive-list">
          {groups.map((group) => (
            <section className="workspace-archive-day" key={group.dateKey}>
              <h3>{group.label}</h3>
              {group.archives.map((archive) => (
                <article className="workspace-archive-item" key={archive.id}>
                  <span><Archive size={21} /></span>
                  <div><strong>{archive.session?.class?.courseName || archive.fileName}</strong><p>{archive.session?.class?.className || 'Class'} · {formatZambianTime(archive.session?.startedAt || archive.createdAt)} CAT · Calendar year {archive.calendarYear}</p></div>
                  <button type="button" className="btn-secondary" onClick={() => onDownload(archive)}><Download size={16} />Download ZIP</button>
                </article>
              ))}
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
