// Turns attendance records into short, readable insight points for the lecturer dashboard.
// Works without any AI service; the same metrics are also what an AI model would be given.

const { ATTENDANCE_PERCENT, DEFAULT_SESSION_MINUTES, requiredMinutes } = require('./attendanceRule');

const TOPICS = ['summary', 'completion', 'absence'];

function plural(count, word, pluralWord) {
  return count + ' ' + (count === 1 ? word : (pluralWord || word + 's'));
}

function percent(part, whole) {
  return whole ? Math.round((part / whole) * 100) : 0;
}

const lengthOf = (record) => record.sessionMinutes || DEFAULT_SESSION_MINUTES;

function computeMetrics(records, sessions) {
  const finished = records.filter((r) => r.status !== 'ATTENDING');
  const attended = finished.filter((r) => r.status === 'ATTENDED');
  const absent = finished.filter((r) => r.status === 'ABSENT');
  const liveSessions = sessions.filter((s) => s.isActive).length;
  const finishedSessions = sessions.length - liveSessions;
  const finishedMinutes = finished.reduce((sum, r) => sum + (r.totalMinutesInRange || 0), 0);
  const totalMinutesAttended = records.reduce((sum, r) => sum + (r.totalMinutesInRange || 0), 0);

  return {
    totalSessions: sessions.length,
    liveSessions,
    finishedSessions,
    totalRegisteredCheckIns: records.length,
    inProgress: records.length - finished.length,
    finishedCheckIns: finished.length,
    totalAttended: attended.length,
    totalAbsent: absent.length,
    attendanceRate: percent(attended.length, finished.length),
    averageAttendancePerDay: finishedSessions ? Number((attended.length / finishedSessions).toFixed(1)) : 0,
    averageMinutesAttended: finished.length ? Math.round(finishedMinutes / finished.length) : 0,
    totalMinutesAttended,
    totalLeftPermanentlyAfterLogin: absent.filter((r) => r.minutesOutOfRange > 15).length,
    totalLeftBrieflyNotMoreThan15: finished.filter((r) => r.minutesOutOfRange > 0 && r.minutesOutOfRange <= 15).length,
    attendancePercentRule: ATTENDANCE_PERCENT,
    stayedFullClass: attended.filter((r) => r.totalMinutesInRange >= lengthOf(r)).length,
    metRuleLeftEarly: attended.filter((r) => r.totalMinutesInRange < lengthOf(r)).length,
    belowRule: finished.filter((r) => r.totalMinutesInRange < requiredMinutes(lengthOf(r))).length,
    shortStays: finished.filter((r) => r.totalMinutesInRange < 10).length,
  };
}

function pickTopic(prompt, requested) {
  if (TOPICS.includes(requested)) return { topic: requested, matched: true };
  const text = String(prompt || '').toLowerCase();
  if (/absen|exit|left|leav|geofence|range|miss|skip/.test(text)) return { topic: 'absence', matched: true };
  if (/\b50\b|\b60\b|complet|minute|stay|long|duration|hour/.test(text)) return { topic: 'completion', matched: true };
  if (/summar|overview|total|average|rate|how many|attend|session|check/.test(text)) return { topic: 'summary', matched: true };
  return { topic: 'summary', matched: false };
}

function buildInsights(m, topic, scopeLabel) {
  const scope = scopeLabel || 'all courses';
  if (!m.totalSessions) {
    return { title: 'No sessions yet', points: ['Start a session for ' + scope + ' and insights will appear here once students check in.'] };
  }
  if (!m.finishedCheckIns) {
    const points = [plural(m.totalSessions, 'session') + ' for ' + scope + ', but no finished check-ins yet.'];
    if (m.inProgress) points.push(plural(m.inProgress, 'student is', 'students are') + ' checked in to a live session right now.');
    points.push('Results are counted when a session ends.');
    return { title: 'Waiting for results', points };
  }

  const live = m.liveSessions ? ' (' + m.liveSessions + ' still live)' : '';
  const absentWithoutLongExit = Math.max(0, m.totalAbsent - m.totalLeftPermanentlyAfterLogin);

  if (topic === 'completion') {
    return {
      title: 'Time in class',
      points: [
        'Stayed for the whole class: ' + plural(m.stayedFullClass, 'student') + '.',
        'Reached ' + ATTENDANCE_PERCENT + '% of the class, then left (still counted as attended): ' + plural(m.metRuleLeftEarly, 'student') + '.',
        'Below ' + ATTENDANCE_PERCENT + '% of the class: ' + plural(m.belowRule, 'student') + '.',
        'Average time in range: ' + plural(m.averageMinutesAttended, 'minute') + ' per check-in.',
        'To be marked attended, a student needs to be in range for ' + ATTENDANCE_PERCENT + '% of the class (48 of 60 minutes, 96 of 120, 144 of 180) and pass 2 location checks.',
      ],
    };
  }

  if (topic === 'absence') {
    const points = [
      'Absent: ' + m.totalAbsent + ' of ' + plural(m.finishedCheckIns, 'check-in') + ' (' + (100 - m.attendanceRate) + '%).',
      'Left the class area for more than 15 minutes: ' + plural(m.totalLeftPermanentlyAfterLogin, 'student') + '.',
      'Stepped out briefly (15 minutes or less): ' + plural(m.totalLeftBrieflyNotMoreThan15, 'student') + '.',
    ];
    if (absentWithoutLongExit) {
      points.push(plural(absentWithoutLongExit, 'absence') + ' had no long exit — usually too few minutes in range or missed location checks.');
    }
    return { title: 'Absences and exits', points };
  }

  const points = [
    plural(m.totalSessions, 'session') + ' for ' + scope + live + '.',
    plural(m.finishedCheckIns, 'check-in') + ': ' + m.totalAttended + ' attended, ' + m.totalAbsent + ' absent — a ' + m.attendanceRate + '% attendance rate.',
    'On average ' + plural(m.averageAttendancePerDay, 'student') + ' attended each finished session.',
    'Students stayed in range for ' + plural(m.averageMinutesAttended, 'minute') + ' on average.',
  ];
  if (m.shortStays && m.shortStays >= m.finishedCheckIns / 2) {
    points.push('Most check-ins stopped within 10 minutes. Students may be closing the page or losing location after checking in — remind them to keep ZEDCLASS open for the whole class.');
  }
  return { title: 'Attendance summary', points };
}

module.exports = { computeMetrics, pickTopic, buildInsights, plural, TOPICS };
