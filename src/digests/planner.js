// Choose which Notion records become Google Tasks, by rule (no LLM).
//
// Every task's notes (its description in Google Tasks) is exactly the record's name, which is
// also the Inbox Log "Destination Name". Maintenance closes records by matching a completed
// task's notes to that name, so no model is needed to tell which record a task belongs to.

const { prop } = require('./format');

const TITLE_LIMIT = 120;

// Full text of a title/rich_text property (prop.title only reads the first segment)
const fullText = (page, name) => {
  const p = page.properties?.[name];
  return (p?.title || p?.rich_text || []).map(t => t.plain_text).join('').trim();
};

const recordName = (page) => fullText(page, 'Name');

const clip = (text, limit = TITLE_LIMIT) =>
  text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}…`;

// Notes of open tasks, so a record that already has one isn't tasked twice
const openTaskNotes = (openTasks) => new Set(openTasks.map(t => (t.notes || '').trim()).filter(Boolean));

const daysBetween = (from, to) => Math.floor((new Date(to) - new Date(from)) / 86400000);

// One candidate per record. kind decides wording and the updater used to mark it Active.
const adminTask = (page) => ({
  kind: 'admin',
  sourceId: page.id,
  title: clip(recordName(page)),
  notes: recordName(page),
  due: prop.date(page, 'Due Date') || null,
  status: prop.select(page, 'Status')
});

const projectTask = (page) => {
  const name = recordName(page);
  const next = fullText(page, 'Next Action');
  return {
    kind: 'projects',
    sourceId: page.id,
    title: clip(next && next !== name ? next : name),
    notes: name,
    due: null,
    status: prop.select(page, 'Status'),
    lastTouched: prop.date(page, 'Last Touched') || null
  };
};

const personTask = (page) => {
  const name = recordName(page);
  const followUp = fullText(page, 'Follow-ups').split('\n')[0];
  return {
    kind: 'people',
    sourceId: page.id,
    title: clip(followUp ? `${name}: ${followUp}` : `Follow up with ${name}`),
    notes: name,
    due: null,
    status: prop.select(page, 'Status')
  };
};

// Backlog first (an Active record has been tasked before), then by the given key
const backlogFirst = (key) => (a, b) =>
  (a.status === 'Backlog' ? 0 : 1) - (b.status === 'Backlog' ? 0 : 1) || key(a, b);

// Daily: up to `limit` tasks. Order: admin due today/overdue/undated (soonest first), then
// project next actions (least recently touched first), then people follow-ups.
const planDailyTasks = ({ dueAdmin = [], projects = [], people = [], openTasks = [], limit = 3 }) => {
  const taken = openTaskNotes(openTasks);
  const byDue = (a, b) => (a.due || '9999').localeCompare(b.due || '9999');
  const byTouched = (a, b) => (a.lastTouched || '').localeCompare(b.lastTouched || '');

  const candidates = [
    ...dueAdmin.map(adminTask).sort(backlogFirst(byDue)),
    ...projects.map(projectTask).filter(t => t.title).sort(backlogFirst(byTouched)),
    ...people.filter(p => fullText(p, 'Follow-ups')).map(personTask).sort(backlogFirst(() => 0))
  ];

  const plan = [];
  for (const task of candidates) {
    if (plan.length >= limit) break;
    if (!task.notes || taken.has(task.notes)) continue;
    taken.add(task.notes);
    plan.push(task);
  }
  return plan;
};

// Weekly (Sunday night): schedule next week's admin tasks on their due dates, and put stale
// projects (untouched for `staleDays`) on Monday, so nothing quietly sits in Backlog.
const planWeeklyTasks = ({ upcomingAdmin = [], projects = [], openTasks = [], needsReviewCount = 0, now = new Date(), staleDays = 14, limit = 5, monday }) => {
  const taken = openTaskNotes(openTasks);
  const plan = [];
  const add = (task) => {
    if (plan.length >= limit || !task.notes || taken.has(task.notes)) return;
    taken.add(task.notes);
    plan.push(task);
  };

  if (needsReviewCount > 0) {
    add({
      kind: 'review',
      sourceId: null,
      title: `Review ${needsReviewCount} capture${needsReviewCount === 1 ? '' : 's'} waiting in Needs Review`,
      notes: 'Needs Review',
      due: monday || null
    });
  }

  upcomingAdmin.map(adminTask)
    .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'))
    .forEach(add);

  projects.map(projectTask)
    .filter(t => t.status !== 'Blocked' && (!t.lastTouched || daysBetween(t.lastTouched, now) >= staleDays))
    .sort((a, b) => (a.lastTouched || '').localeCompare(b.lastTouched || ''))
    .forEach(t => add({ ...t, due: monday || null }));

  return plan;
};

// Completed tasks matched to open Inbox Log rows by exact name: task notes === Destination Name.
// A name shared by several open rows (a person captured twice) closes all of them, since they
// point at the same record. Returns [{ entry, task }].
const matchCompletedTasks = (completedTasks, openInboxRows) => {
  const byName = new Map();
  for (const row of openInboxRows) {
    const name = fullText(row, 'Destination Name');
    if (!name) continue;
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(row);
  }

  const matches = [];
  const seen = new Set();
  for (const task of completedTasks) {
    const rows = byName.get((task.notes || '').trim()) || [];
    for (const entry of rows) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      matches.push({ entry, task });
    }
  }
  return matches;
};

module.exports = { planDailyTasks, planWeeklyTasks, matchCompletedTasks, recordName, fullText };
