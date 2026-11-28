const test = require('node:test');
const assert = require('node:assert');
const { formatDailyDigest, formatWeeklyDigest, dailyWatchOut, dailySmallWin, weeklyPattern } = require('../src/digests/slackDigest');

// Monday 2026-11-30, 5am Phoenix
const NOW = new Date('2026-11-30T12:00:00Z');
const rt = (t) => [{ plain_text: t }];
const page = (name, extra = {}) => ({
  id: name,
  properties: {
    Name: { title: rt(name) },
    Status: { select: { name: extra.status || 'Backlog' } },
    'Due Date': extra.due ? { date: { start: extra.due } } : { date: null },
    'Last Touched': extra.touched ? { date: { start: extra.touched } } : { date: null },
    Created: extra.created ? { date: { start: extra.created } } : { date: null },
    'Follow-ups': { rich_text: extra.followUp ? rt(extra.followUp) : [] }
  }
});

test('daily: main\'s section layout, built only from the data', () => {
  const text = formatDailyDigest({
    createdTasks: [{ id: 't1', title: 'Submit AWS budget' }],
    openTasks: [{ id: 't1', title: 'Submit AWS budget' }, { id: 't2', title: 'Book a desk' }],
    people: [page('Ketaki', { followUp: 'Finalize the Redis outage AAR' })],
    dueAdmin: [page('Follow up on slow Reserve credit provisions', { due: '2026-11-24' })],
    projects: [page('Catalog Modernization', { touched: '2026-10-02' })],
    completedTasks: [{ title: 'Review the October MBR', completed: '2026-11-28T15:00:00Z' }],
    userName: 'Bryan',
    now: NOW
  });
  assert.strictEqual(text, [
    'Good morning, Bryan!',
    '',
    '*Top Actions Today:*',
    '1. Submit AWS budget _(new)_',
    '2. Book a desk',
    '',
    '*People to Connect With:*',
    '- Ketaki: Finalize the Redis outage AAR',
    '',
    '*Watch Out For:*',
    '"Follow up on slow Reserve credit provisions" is 6 days overdue. "Catalog Modernization" hasn\'t been touched in 59 days.',
    '',
    '*One Small Win to Notice:*',
    'You finished "Review the October MBR".'
  ].join('\n'));
});

test('daily: empty sections are left out, and an empty day still gets a short post', () => {
  const text = formatDailyDigest({ now: NOW });
  assert.strictEqual(text, 'Good morning!\n\nNothing due today and nothing waiting. Enjoy the clear runway.');
});

test('watch out: several overdue tasks name the oldest; recent projects are not flagged', () => {
  const out = dailyWatchOut({
    dueAdmin: [page('Newer', { due: '2026-11-28' }), page('Oldest', { due: '2026-11-20' }), page('Due today', { due: '2026-11-30' })],
    projects: [page('Fresh', { touched: '2026-11-27' })],
    today: '2026-11-30'
  });
  assert.strictEqual(out, 'You have 2 overdue tasks; the oldest, "Oldest", is 10 days late.');
  assert.strictEqual(dailyWatchOut({ dueAdmin: [], projects: [], today: '2026-11-30' }), null);
});

test('small win: the latest completed task, counting the rest', () => {
  assert.strictEqual(dailySmallWin([
    { title: 'Older', completed: '2026-11-27T10:00:00Z' },
    { title: 'Latest', completed: '2026-11-29T10:00:00Z' }
  ]), 'You finished "Latest", plus 1 other task in the last few days.');
  assert.strictEqual(dailySmallWin([]), null);
});

test('weekly: stats compare with the prior-week average; loops, review, meetings and focus listed', () => {
  const text = formatWeeklyDigest({
    stats: { weekEnding: '2026-11-29', captures: 9, byCategory: { admin: 6, projects: 2, people: 1 }, tasksCompleted: 3 },
    history: [{ captures: 6, tasksCompleted: 5 }, { captures: 6, tasksCompleted: 5 }],
    completedTasks: [{ title: 'Review the October MBR' }],
    projects: [page('Catalog Modernization', { touched: '2026-10-02' }), page('EFD onboarding', { status: 'Blocked', touched: '2026-11-20' })],
    openAdmin: [page('Book a desk', { created: '2026-11-10' })],
    needsReview: [{ properties: { 'Original Text': { title: rt('Something ambiguous') } } }],
    upcomingEvents: [{ summary: 'Catalog 1:1', start: { dateTime: '2026-12-01T17:00:00Z' } }, { summary: 'Canceled: Retro', start: { dateTime: '2026-12-02T17:00:00Z' } }],
    createdTasks: [{ title: 'Submit AWS budget', due: '2026-12-02T00:00:00.000Z' }],
    userName: 'Bryan',
    now: NOW
  });
  for (const line of [
    '*Week in Review for Bryan*',
    '- Captures: 9 (admin 6, projects 2, people 1), up from a 6.0 average',
    '- Tasks completed: 3, down from a 5.0 average',
    '*What Moved Forward:*\n- Review the October MBR',
    '- EFD onboarding (blocked)',
    '- Catalog Modernization (untouched 59 days)',
    '- Book a desk (in Backlog 20 days)',
    '*Needs Review:*\n- Something ambiguous',
    '- Tue, Dec 1: Catalog 1:1',
    'You captured 9 items but completed 3 tasks: the backlog is growing faster than it shrinks.',
    '*Suggested Focus for Next Week:*\n1. Submit AWS budget (Wed, Dec 2)'
  ]) assert.ok(text.includes(line), `missing: ${line}\n---\n${text}`);
  assert.ok(!text.includes('Retro'), 'canceled meetings are skipped');
});

test('weekly: no history means no trend claims; patterns need real support', () => {
  const text = formatWeeklyDigest({ stats: { captures: 4, byCategory: { admin: 4 }, tasksCompleted: 4 }, now: NOW });
  assert.ok(text.includes('- Captures: 4 (admin 4)\n') && !text.includes('average'));
  assert.strictEqual(weeklyPattern({ captures: 4, tasksCompleted: 4, byCategory: { admin: 4 } }, []), null);
  assert.strictEqual(
    weeklyPattern({ captures: 6, tasksCompleted: 5, byCategory: { admin: 1, projects: 5 } }, [{ byCategory: { admin: 5, projects: 1 } }]),
    'Admin captures went down by 4 from last week.'
  );
});
