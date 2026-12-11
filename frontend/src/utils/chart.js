// Groups the server's per-day counts into a sensible number of bars for the attendance chart.
// 7 and 30 days -> one bar per day, 90 days -> one bar per week, a year -> one bar per month.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parts(dateKey) {
  const [year, month, day] = String(dateKey).split('-').map(Number);
  return { year, month, day, weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay() };
}

const shortDate = (key) => { const p = parts(key); return p.day + ' ' + MONTHS[p.month - 1]; };

export function chartGrouping(dayCount) {
  if (dayCount > 120) return 'month';
  if (dayCount > 31) return 'week';
  return 'day';
}

export function bucketChartDays(days = []) {
  const grouping = chartGrouping(days.length);
  const buckets = [];
  days.forEach((day, index) => {
    const p = parts(day.date);
    let key;
    if (grouping === 'month') key = p.year + '-' + p.month;
    else if (grouping === 'week') key = 'w' + Math.floor(index / 7);
    else key = day.date;

    let bucket = buckets[buckets.length - 1];
    if (!bucket || bucket.key !== key) {
      bucket = { key, start: day.date, end: day.date, checkIns: 0, attended: 0, sessions: 0 };
      buckets.push(bucket);
    }
    bucket.end = day.date;
    bucket.checkIns += day.checkIns || 0;
    bucket.attended += day.attended || 0;
    bucket.sessions += day.sessions || 0;
  });

  return buckets.map((bucket, index) => {
    const p = parts(bucket.start);
    let label;
    let title;
    if (grouping === 'month') {
      // Months from the previous year get a short year so two "Dec" bars can't be confused.
      const lastYear = parts(buckets[buckets.length - 1].start).year;
      label = MONTHS[p.month - 1] + (p.year !== lastYear ? " '" + String(p.year).slice(2) : '');
      title = MONTHS[p.month - 1] + ' ' + p.year;
    } else if (grouping === 'week') {
      label = shortDate(bucket.start);
      title = 'Week of ' + shortDate(bucket.start) + ' – ' + shortDate(bucket.end);
    } else if (days.length <= 7) {
      label = WEEKDAYS[p.weekday];
      title = WEEKDAYS[p.weekday] + ' ' + shortDate(bucket.start);
    } else {
      label = shortDate(bucket.start);
      title = WEEKDAYS[p.weekday] + ' ' + shortDate(bucket.start);
    }
    const total = buckets.length;
    const labelEvery = total > 14 ? Math.ceil(total / 7) : 1;
    // Always label the newest bar so "today" / "this month" is easy to find.
    const showLabel = (total - 1 - index) % labelEvery === 0;
    return { ...bucket, label, title, showLabel, absent: Math.max(0, bucket.checkIns - bucket.attended) };
  });
}

export function niceMax(value) {
  if (value <= 4) return Math.max(1, value);
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * magnitude * 4 >= value) * magnitude;
  return Math.ceil(value / step) * step;
}

export const groupingText = {
  day: 'Daily check-ins',
  week: 'Weekly check-ins',
  month: 'Monthly check-ins',
};
