const test = require('node:test');
const assert = require('node:assert');
const { planDailyTasks, planWeeklyTasks, matchCompletedTasks } = require('../src/digests/planner');
const { nextMonday } = require('../src/digests/weekly');

const rt = (text) => [{ plain_text: text }];
const page = (id, name, extra = {}) => ({
  id,
  properties: {
    Name: { title: rt(name) },
    Status: { select: { name: extra.status || 'Backlog' } },
    'Due Date': extra.due ? { date: { start: extra.due } } : { date: null },
    'Next Action': { rich_text: extra.next ? rt(extra.next) : [] },
    'Follow-ups': { rich_text: extra.followUp ? rt(extra.followUp) : [] },
    'Last Touched': extra.touched ? { date: { start: extra.touched } } : { date: null }
  }
});
const inboxRow = (id, destinationName, filedTo = 'admin') => ({
  id,
  properties: {
    'Destination Name': { rich_text: rt(destinationName) },
    'Filed-To': { select: { name: filedTo } }
  }
});

test('every task description is exactly the record name', () => {
  const plan = planDailyTasks({
    dueAdmin: [page('a1', 'Submit AWS budget', { due: '2026-11-27' })],
    projects: [page('p1', 'Catalog migration', { next: 'Write up the approach' })],
    people: [page('h1', 'Ketaki', { followUp: 'Ask about the AAR doc' })]
  });
  assert.deepStrictEqual(plan.map(t => [t.title, t.notes, t.sourceId, t.kind]), [
    ['Submit AWS budget', 'Submit AWS budget', 'a1', 'admin'],
    ['Write up the approach', 'Catalog migration', 'p1', 'projects'],
    ['Ketaki: Ask about the AAR doc', 'Ketaki', 'h1', 'people']
  ]);
});

test('daily: overdue admin first, Backlog before Active, capped at the limit', () => {
  const plan = planDailyTasks({
    dueAdmin: [
      page('late', 'Late', { due: '2026-11-20', status: 'Active' }),
      page('soon', 'Soon', { due: '2026-11-25' }),
      page('old', 'Old', { due: '2026-11-01' })
    ],
    projects: [page('p', 'Project', { next: 'Next step' })],
    limit: 3
  });
  assert.deepStrictEqual(plan.map(t => t.sourceId), ['old', 'soon', 'late']);
});

test('daily: a record that already has an open task is skipped', () => {
  const plan = planDailyTasks({
    dueAdmin: [page('a1', 'Submit AWS budget'), page('a2', 'Book a desk')],
    openTasks: [{ title: 'anything', notes: 'Submit AWS budget' }]
  });
  assert.deepStrictEqual(plan.map(t => t.sourceId), ['a2']);
});

test('weekly: review reminder, then this week\'s admin by due date, then stale projects on Monday', () => {
  const plan = planWeeklyTasks({
    upcomingAdmin: [page('a2', 'Later', { due: '2026-12-03' }), page('a1', 'Sooner', { due: '2026-12-01' })],
    projects: [
      page('fresh', 'Fresh', { touched: '2026-11-25' }),
      page('stale', 'Stale', { touched: '2026-10-01' }),
      page('blocked', 'Blocked', { touched: '2026-09-01', status: 'Blocked' })
    ],
    needsReviewCount: 2,
    now: new Date('2026-11-29T20:00:00-07:00'),
    monday: '2026-11-30'
  });
  assert.deepStrictEqual(plan.map(t => [t.notes, t.due]), [
    ['Needs Review', '2026-11-30'],
    ['Sooner', '2026-12-01'],
    ['Later', '2026-12-03'],
    ['Stale', '2026-11-30']
  ]);
  assert.strictEqual(plan[0].title, 'Review 2 captures waiting in Needs Review');
});

test('completed tasks close Inbox Log rows whose Destination Name equals the task notes', () => {
  const rows = [inboxRow('r1', 'Submit AWS budget'), inboxRow('r2', 'Ketaki', 'people'), inboxRow('r3', 'Ketaki', 'people'), inboxRow('r4', 'Book a desk')];
  const matches = matchCompletedTasks([
    { title: 'Submit AWS budget', notes: 'Submit AWS budget' },
    { title: 'Ketaki: ask about AAR', notes: 'Ketaki' },
    { title: 'Book a desk', notes: 'Book a desk for Tuesday' },
    { title: 'No notes' }
  ], rows);
  assert.deepStrictEqual(matches.map(m => m.entry.id), ['r1', 'r2', 'r3']);
});

test('next Monday from a Sunday-night run, in Phoenix time', () => {
  assert.strictEqual(nextMonday(new Date('2026-11-30T03:00:00Z')), '2026-11-30'); // Sun 8pm Phoenix
  assert.strictEqual(nextMonday(new Date('2026-11-30T19:00:00Z')), '2026-12-07'); // Mon noon Phoenix
});
