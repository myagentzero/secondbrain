// Deterministic Slack digests, built from the data by rule (no model).
//
// Same sections main's Claude digests used, so the posts look familiar. Every line comes from a
// Notion record, a Google Task or a stored weekly stat, so nothing can be invented. A local model
// was benchmarked for the free-text parts and got 2 of 12 right (see training/DIGESTS.md).

const { prop } = require('./format');
const { phoenixDate } = require('../time');

const DAY_MS = 86400000;
const STALE_DAYS = 7;
const MAX_LIST = 5;
const ACTION_LIMIT = 90;

const fullText = (page, name) => {
  const p = page.properties?.[name];
  return (p?.title || p?.rich_text || []).map(t => t.plain_text).join('').trim();
};
const nameOf = (page) => fullText(page, 'Name') || 'Untitled';
const daysSince = (date, today) => (date ? Math.floor((new Date(today) - new Date(date.slice(0, 10))) / DAY_MS) : null);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const clip = (text, n = 140) => (text.length <= n ? text : `${text.slice(0, n - 1).trimEnd()}…`);

// "*Heading:*" block, or '' when there is nothing to list
const block = (heading, lines) => (lines.length ? `*${heading}:*\n${lines.join('\n')}\n\n` : '');

// Human date: "Mon, Dec 7" (Phoenix)
const shortDate = (ymd) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

// ----- Daily -----

// Overdue admin tasks and projects untouched for a week, most urgent first
const dailyWatchOut = ({ dueAdmin = [], projects = [], today }) => {
  const overdue = dueAdmin
    .map(p => ({ name: nameOf(p), due: prop.date(p, 'Due Date') }))
    .filter(t => t.due && t.due.slice(0, 10) < today)
    .sort((a, b) => a.due.localeCompare(b.due));
  const stale = projects
    .map(p => ({ name: nameOf(p), age: daysSince(prop.date(p, 'Last Touched'), today) }))
    .filter(p => p.age !== null && p.age >= STALE_DAYS)
    .sort((a, b) => b.age - a.age);

  const parts = [];
  if (overdue.length) {
    const [first] = overdue;
    const late = daysSince(first.due, today);
    parts.push(overdue.length === 1
      ? `"${first.name}" is ${plural(late, 'day')} overdue.`
      : `You have ${overdue.length} overdue tasks; the oldest, "${first.name}", is ${plural(late, 'day')} late.`);
  }
  if (stale.length) {
    const [first] = stale;
    parts.push(stale.length === 1
      ? `"${first.name}" hasn't been touched in ${plural(first.age, 'day')}.`
      : `${plural(stale.length, 'project')} haven't been touched in a week or more, starting with "${first.name}" (${plural(first.age, 'day')}).`);
  }
  return parts.join(' ') || null;
};

// The most recently completed Google Task
const dailySmallWin = (completedTasks = []) => {
  const latest = [...completedTasks]
    .filter(t => t.title && t.completed)
    .sort((a, b) => b.completed.localeCompare(a.completed))[0];
  if (!latest) return null;
  const more = completedTasks.length - 1;
  return `You finished "${clip(latest.title, 100)}"${more > 0 ? `, plus ${plural(more, 'other task')} in the last few days` : ''}.`;
};

// Daily post: main's layout (Top Actions, People, Watch Out For, Small Win)
const formatDailyDigest = ({ createdTasks = [], openTasks = [], people = [], dueAdmin = [], projects = [], completedTasks = [], userName = null, now = new Date() }) => {
  const today = phoenixDate(now);
  let text = `Good morning${userName ? `, ${userName}` : ''}!\n\n`;

  // New tasks first, then what's already open, so the list is the whole day
  const created = new Set(createdTasks.map(t => t.id));
  const actions = [
    ...createdTasks.map(t => `${clip(t.title, ACTION_LIMIT)} _(new)_`),
    ...openTasks.filter(t => !created.has(t.id)).map(t => clip(t.title || '', ACTION_LIMIT))
  ].filter(Boolean).slice(0, MAX_LIST).map((t, i) => `${i + 1}. ${t}`);
  text += block('Top Actions Today', actions);

  // People whose follow-up just became a task are already in the list above
  const tasked = new Set(createdTasks.map(t => t.notes).filter(Boolean));
  const followUps = people
    .map(p => ({ name: nameOf(p), followUp: fullText(p, 'Follow-ups').split('\n')[0] }))
    .filter(p => p.followUp && !tasked.has(p.name))
    .slice(0, 3)
    .map(p => `- ${p.name}: ${clip(p.followUp, ACTION_LIMIT)}`);
  text += block('People to Connect With', followUps);

  const watch = dailyWatchOut({ dueAdmin, projects, today });
  if (watch) text += `*Watch Out For:*\n${watch}\n\n`;

  const win = dailySmallWin(completedTasks);
  if (win) text += `*One Small Win to Notice:*\n${win}\n`;

  if (!actions.length && !followUps.length && !watch && !win) text += 'Nothing due today and nothing waiting. Enjoy the clear runway.';
  return text.trim();
};

// ----- Weekly -----

const average = (weeks, key) => {
  const values = weeks.map(w => w[key]).filter(v => typeof v === 'number');
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
};

// "9 (admin 6, projects 2, people 1), up from a 6.0 average"
const trend = (value, avg) => {
  if (avg === null) return '';
  if (value > avg * 1.2) return `, up from a ${avg.toFixed(1)} average`;
  if (value < avg * 0.8) return `, down from a ${avg.toFixed(1)} average`;
  return `, about your ${avg.toFixed(1)} average`;
};

const quickStats = (stats, history) => {
  const cats = Object.entries(stats.byCategory || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
  return [
    `- Captures: ${stats.captures}${cats ? ` (${cats})` : ''}${trend(stats.captures, average(history, 'captures'))}`,
    `- Tasks completed: ${stats.tasksCompleted}${trend(stats.tasksCompleted, average(history, 'tasksCompleted'))}`
  ];
};

// One observation the numbers support, or null
const weeklyPattern = (stats, history) => {
  const avgCaptures = average(history, 'captures');
  if (stats.captures > 0 && stats.tasksCompleted < stats.captures / 2) {
    return `You captured ${stats.captures} items but completed ${stats.tasksCompleted} tasks: the backlog is growing faster than it shrinks.`;
  }
  const prev = history[history.length - 1];
  if (prev?.byCategory) {
    const shift = Object.keys({ ...stats.byCategory, ...prev.byCategory })
      .map(k => [k, (stats.byCategory?.[k] || 0) - (prev.byCategory[k] || 0)])
      .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
    if (shift && Math.abs(shift[1]) >= 3) {
      return `${shift[0][0].toUpperCase()}${shift[0].slice(1)} captures went ${shift[1] > 0 ? 'up' : 'down'} by ${Math.abs(shift[1])} from last week.`;
    }
  }
  if (avgCaptures !== null && stats.captures === 0) return 'You captured nothing this week.';
  return null;
};

// Sunday post: main's section layout, built from the data
const formatWeeklyDigest = ({
  stats, history = [], completedTasks = [], projects = [], openAdmin = [], needsReview = [],
  upcomingEvents = [], createdTasks = [], userName = null, now = new Date()
}) => {
  const today = phoenixDate(now);
  let text = `*Week in Review${userName ? ` for ${userName}` : ''}*\n\n`;

  text += block('Quick Stats', quickStats(stats, history));

  const moved = [
    ...completedTasks.map(t => t.title).filter(Boolean),
    ...projects.filter(p => (daysSince(prop.date(p, 'Last Touched'), today) ?? 99) < STALE_DAYS && prop.select(p, 'Status') !== 'Blocked').map(nameOf)
  ];
  text += block('What Moved Forward', [...new Set(moved)].slice(0, MAX_LIST).map(t => `- ${clip(t)}`));

  const loops = [
    ...projects.filter(p => prop.select(p, 'Status') === 'Blocked').map(p => `- ${nameOf(p)} (blocked)`),
    ...projects
      .map(p => ({ p, age: daysSince(prop.date(p, 'Last Touched'), today) }))
      .filter(({ p, age }) => prop.select(p, 'Status') !== 'Blocked' && age !== null && age >= STALE_DAYS)
      .sort((a, b) => b.age - a.age)
      .map(({ p, age }) => `- ${nameOf(p)} (untouched ${plural(age, 'day')})`),
    ...openAdmin
      .map(p => ({ p, age: daysSince(prop.date(p, 'Created'), today) }))
      .filter(({ p, age }) => prop.select(p, 'Status') === 'Backlog' && age !== null && age >= STALE_DAYS)
      .sort((a, b) => b.age - a.age)
      .map(({ p, age }) => `- ${nameOf(p)} (in Backlog ${plural(age, 'day')})`)
  ];
  text += block('Open Loops (needs attention)', loops.slice(0, MAX_LIST));

  const review = needsReview.map(r => `- ${clip(fullText(r, 'Original Text') || fullText(r, 'Destination Name') || 'Untitled', 100)}`);
  text += block('Needs Review', review.slice(0, MAX_LIST));

  const meetings = upcomingEvents
    .filter(e => e.summary && !/^canceled:/i.test(e.summary))
    .slice(0, MAX_LIST)
    .map(e => {
      const start = e.start?.dateTime || e.start?.date;
      return `- ${start ? `${shortDate(phoenixDate(new Date(start)))}: ` : ''}${e.summary}`;
    });
  text += block('Week Ahead: Meetings', meetings);

  const pattern = weeklyPattern(stats, history);
  if (pattern) text += `*Patterns I Notice:*\n${pattern}\n\n`;

  text += block('Suggested Focus for Next Week', createdTasks.slice(0, 3).map((t, i) => `${i + 1}. ${t.title}${t.due ? ` (${shortDate(t.due.slice(0, 10))})` : ''}`));

  return text.trim();
};

module.exports = { formatDailyDigest, formatWeeklyDigest, dailyWatchOut, dailySmallWin, weeklyPattern };
