import React from 'react';
import { ArrowRight, Download } from 'lucide-react';
import Modal from './Modal';
import CourseStudents from './CourseStudents';
import { formatRate, formatZambianDate, formatZambianTime, rateTone, zambiaDateKey } from '../utils/format';

/** Detail pop-up for the dashboard: history by date/period, averages, a course, or one session. */
export default function DashboardDetailModal({
  token, detail, onClose, classes, summary, rangeDays, selectedHistoryDate,
  historyLoading, historyError, historySessions, historyCheckIns, courseMetrics,
  onOpenHistory, onOpenSession, onDownloadArchive,
}) {
  return (
    <Modal
              wide={detail.type === 'course'}
              title={detail.type === 'date'
                ? 'Attendance · ' + formatZambianDate(new Date(selectedHistoryDate + 'T12:00:00+02:00'))
                : detail.type === 'sessions'
                  ? 'Sessions held · last ' + rangeDays + ' days'
                  : detail.type === 'checkins'
                    ? 'Student attendance · last ' + rangeDays + ' days'
                    : detail.type === 'average'
                      ? 'Attendance averages and completions'
                      : detail.type === 'course'
                        ? detail.course.courseName + ' insights'
                        : (detail.session?.class?.courseName || courseMetrics?.classInfo?.courseName || 'Session') + ' attendance'}
              onClose={() => onClose()}
            >
              {(detail.type === 'date' || detail.type === 'sessions' || detail.type === 'checkins') && (
                <>
                  {detail.type === 'date' && (
                    <label className="workspace-history-date-control">
                      <span>Choose a date in Zambia</span>
                      <input type="date" value={selectedHistoryDate} max={zambiaDateKey()} onChange={(event) => { if (event.target.value) onOpenHistory('date', event.target.value); }} />
                      <small>Session times are shown in Central Africa Time (CAT).</small>
                    </label>
                  )}
                  {historyLoading && <p className="workspace-detail-state">Loading attendance records…</p>}
                  {historyError && <p className="workspace-detail-error" role="alert">{historyError}</p>}
                  {!historyLoading && !historyError && detail.type === 'checkins' && (
                    historyCheckIns.length === 0
                      ? <p className="workspace-detail-state">No student check-ins in this period.</p>
                      : <div className="workspace-detail-list">{historyCheckIns.map(({ session, ...record }) => (
                        <article className="workspace-detail-record" key={record.id}>
                          <div className="workspace-detail-record-main">
                            <strong>{record.student.fullName}</strong>
                            <span>{record.student.studentId} · {session.class.courseName}</span>
                            <small>{formatZambianDate(session.startedAt)} · Check-in {formatZambianTime(record.checkInTime)} · Check-out {formatZambianTime(record.checkOutTime)}</small>
                          </div>
                          <div className="workspace-detail-record-result">
                            <span className={`badge badge-${record.status.toLowerCase()}`}>{record.status}</span>
                            <strong>{record.totalMinutesInRange} min attended</strong>
                          </div>
                        </article>
                      ))}</div>
                  )}
                  {!historyLoading && !historyError && detail.type !== 'checkins' && (
                    historySessions.length === 0
                      ? <p className="workspace-detail-state">No sessions were recorded on this date.</p>
                      : <div className="workspace-detail-list">{historySessions.map((session) => (
                        <article className="workspace-detail-session" key={session.id}>
                          <div>
                            <strong>{session.class.courseName}</strong>
                            <span>{session.class.className} · {formatZambianDate(session.startedAt)} · Started {formatZambianTime(session.startedAt)}</span>
                            <small>{session.totalStudents} check-ins · {session.attendedCount} attended · {session.absentCount} absent · {session.durationMinutes} minute session</small>
                          </div>
                          <div className="workspace-detail-session-actions">
                            {session.isActive && <span className="workspace-live-badge"><i />LIVE</span>}
                            {session.archive && <button type="button" className="btn-secondary" onClick={() => onDownloadArchive(session.archive)}><Download size={15} />ZIP</button>}
                            <button type="button" className="btn-secondary" onClick={() => onOpenSession(session)}>Attendance details</button>
                          </div>
                        </article>
                      ))}</div>
                  )}
                </>
              )}

              {detail.type === 'average' && (
                <div className="workspace-detail-content">
                  <p className="workspace-modal-copy">Based on the last {rangeDays} days of recorded sessions.</p>
                  <div className="workspace-detail-metrics">
                    <div><strong>{summary.averageCheckInsPerSession ?? 0}</strong><span>Check-ins per session</span></div>
                    <div><strong>{summary.averageMinutesInRange ?? 0}</strong><span>Average minutes in range</span></div>
                    <div><strong>{summary.totalMinutesInRange || 0}</strong><span>Total minutes attended</span></div>
                    <div><strong>{summary.attended || 0}</strong><span>Completed attendance</span></div>
                    <div><strong>{summary.absent || 0}</strong><span>Absences</span></div>
                    <div><strong>{summary.currentlyAttending || 0}</strong><span>Currently attending</span></div>
                    <div><strong>{summary.briefOutOfRangeExits || 0}</strong><span>Brief out-of-range exits</span></div>
                    <div><strong>{(summary.completed50To59Minutes || 0) + (summary.completed60Minutes || 0)}</strong><span>50–60 minute completions</span></div>
                  </div>
                  <button type="button" className="workspace-text-button" onClick={() => onOpenHistory('checkins')}>View student attendance details <ArrowRight size={16} /></button>
                </div>
              )}

              {detail.type === 'course' && (
                <div className="workspace-detail-content">
                  {historyLoading && <p className="workspace-detail-state">Loading course history…</p>}
                  {historyError && <p className="workspace-detail-error" role="alert">{historyError}</p>}
                  {!historyLoading && !historyError && courseMetrics && (
                    <>
                      <p className="workspace-modal-copy">{courseMetrics.classInfo.className} · Year {courseMetrics.classInfo.yearOfStudy} · Calendar year {courseMetrics.classInfo.calendarYear}</p>
                      <div className="workspace-detail-metrics">
                        <div><strong className={`workspace-rate-text is-${rateTone(classes.find((c) => c.id === courseMetrics.classInfo.id)?.attendanceRate)}`}>{formatRate(classes.find((c) => c.id === courseMetrics.classInfo.id)?.attendanceRate)}</strong><span>Course attendance</span></div>
                        <div><strong>{courseMetrics.summary.totalLectures}</strong><span>Sessions held</span></div>
                        <div><strong>{courseMetrics.summary.totalCheckIns}</strong><span>Student check-ins</span></div>
                        <div><strong>{courseMetrics.summary.totalCompletedAttendance}</strong><span>Completed attendance</span></div>
                        <div><strong>{courseMetrics.summary.avgLectureDurationMins}</strong><span>Average session minutes</span></div>
                        <div><strong>{courseMetrics.attendanceInsights?.averageMinutesInRange ?? 0}</strong><span>Average student minutes</span></div>
                        <div><strong>{courseMetrics.attendanceInsights?.absent ?? 0}</strong><span>Absences</span></div>
                        <div><strong>{courseMetrics.attendanceInsights?.briefOutOfRangeExits ?? 0}</strong><span>Brief exits under 15 min</span></div>
                        <div><strong>{(courseMetrics.attendanceInsights?.completed50To59Minutes ?? 0) + (courseMetrics.attendanceInsights?.completed60Minutes ?? 0)}</strong><span>50–60 minute completions</span></div>
                      </div>
                      <CourseStudents
                        token={token}
                        classInfo={courseMetrics.classInfo}
                        sessions={courseMetrics.sessions}
                        focusStudentId={detail.focusStudentId}
                      />
                      <h3 className="workspace-detail-heading">Course sessions</h3>
                      {courseMetrics.sessions.length === 0
                        ? <p className="workspace-detail-state">No sessions have been recorded for this course.</p>
                        : <div className="workspace-detail-list">{courseMetrics.sessions.map((session) => (
                          <article className="workspace-detail-session" key={session.id}>
                            <div>
                              <strong>{session.dateLabel} · {formatZambianTime(session.startedAt)}</strong>
                              <span>{session.totalStudents} check-ins · {session.attendedCount} attended · {session.absentCount} absent</span>
                              <small>Average student time in range: {session.avgMinutesInRange} min · Session length: {session.durationMinutes} min</small>
                            </div>
                            <button type="button" className="btn-secondary" onClick={() => onOpenSession({ ...session, class: courseMetrics.classInfo })}>View attendees</button>
                          </article>
                        ))}</div>}
                    </>
                  )}
                </div>
              )}

              {detail.type === 'session' && (
                <div className="workspace-detail-content">
                  {(() => {
                    const session = detail.session;
                    const courseName = session.class?.courseName || courseMetrics?.classInfo?.courseName || 'Course';
                    const records = session.records || [];
                    return <>
                      <p className="workspace-modal-copy">{courseName} · {formatZambianDate(session.startedAt)} · Started {formatZambianTime(session.startedAt)} · {session.durationMinutes} minute session</p>
                      <div className="workspace-detail-metrics workspace-detail-metrics-compact">
                        <div><strong>{session.totalStudents ?? records.length}</strong><span>Check-ins</span></div>
                        <div><strong>{session.attendedCount ?? records.filter((record) => record.status === 'ATTENDED').length}</strong><span>Attended</span></div>
                        <div><strong>{session.absentCount ?? records.filter((record) => record.status === 'ABSENT').length}</strong><span>Absent</span></div>
                      </div>
                      <h3 className="workspace-detail-heading">Student attendance and time in class</h3>
                      {records.length === 0
                        ? <p className="workspace-detail-state">No students checked in during this session.</p>
                        : <div className="workspace-detail-list">{records.map((record) => (
                          <article className="workspace-detail-record" key={record.id}>
                            <div className="workspace-detail-record-main">
                              <strong>{record.student.fullName}</strong>
                              <span>{record.student.studentId}</span>
                              <small>In {formatZambianTime(record.checkInTime)} · Out {formatZambianTime(record.checkOutTime)}</small>
                            </div>
                            <div className="workspace-detail-record-result">
                              <span className={`badge badge-${record.status.toLowerCase()}`}>{record.status}</span>
                              <strong>{record.totalMinutesInRange} min in range</strong>
                            </div>
                          </article>
                        ))}</div>}
                    </>;
                  })()}
                </div>
              )}
            </Modal>
  );
}
