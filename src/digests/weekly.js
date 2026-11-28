// Weekly run (Sunday 8pm): create next week's Google Tasks by rule, then post a rule-based
// weekly review to Slack (src/digests/slackDigest.js). No LLM.
//   - Backlog admin tasks due in the next 7 days, on their due dates
//   - projects untouched for 14+ days, on Monday, so nothing sits in Backlog unnoticed
//   - one "review N captures in Needs Review" task when any are waiting
// It also records the week's stats and deletes completed tasks older than 7 days, as before.

const {
  queryWeekInboxLog,
  queryAllOpenProjects,
  queryAllOpenAdmin,
  queryAdminDueWithin,
  queryNeedsReviewInboxLog
} = require('../notion/databases');
const { createTasksFromPlan, deleteOldCompletedTasks, listCompletedTasks, listTasks } = require('../tasks/tasks');
const { planWeeklyTasks } = require('./planner');
const { activateTaskedRecords } = require('./daily');
const { computeWeekStats, saveWeekStats, getHistory } = require('./weeklyStats');
const { formatWeeklyDigest } = require('./slackDigest');
const { getUpcomingEvents } = require('../calendar/sync');
const { getApp } = require('../slack/client');
const { getSlackConfig, getUserName } = require('../config');

const UPCOMING_MEETING_DAYS = 7;
const { phoenixDate } = require('../time');

const WEEKLY_TASK_LIMIT = 5;
const STALE_PROJECT_DAYS = 14;

// The next Monday as YYYY-MM-DD, in Phoenix time (the run is Sunday night)
const nextMonday = (now = new Date()) => {
  const today = new Date(`${phoenixDate(now)}T00:00:00Z`);
  const add = ((8 - today.getUTCDay()) % 7) || 7;
  today.setUTCDate(today.getUTCDate() + add);
  return today.toISOString().slice(0, 10);
};

const runWeeklyDigest = async (now = new Date()) => {
  console.log('Running weekly task planning...');

  const [inboxLog, projects, openAdmin, upcomingAdmin, needsReview, openTasks, completedTasks, upcomingEvents] = await Promise.all([
    queryWeekInboxLog(),
    queryAllOpenProjects(),
    queryAllOpenAdmin(),
    queryAdminDueWithin(7),
    queryNeedsReviewInboxLog(),
    listTasks(),
    listCompletedTasks(7),
    getUpcomingEvents(UPCOMING_MEETING_DAYS).catch(error => {
      console.error('Failed to fetch upcoming meetings:', error.message);
      return [];
    })
  ]);

  console.log(`Found ${upcomingAdmin.results.length} admin tasks due this week, ${projects.results.length} open projects, ${needsReview.results.length} needing review, ${openTasks.length} open Google Tasks`);

  const plan = planWeeklyTasks({
    upcomingAdmin: upcomingAdmin.results,
    projects: projects.results,
    openTasks,
    needsReviewCount: needsReview.results.length,
    now,
    staleDays: STALE_PROJECT_DAYS,
    limit: WEEKLY_TASK_LIMIT,
    monday: nextMonday(now)
  });

  // The weekly plan is the week's schedule, so it is created even when tasks are open
  const created = plan.length ? await createTasksFromPlan(plan, { maxOpen: Infinity, openTasks }) : [];
  await activateTaskedRecords(created);

  // History is read before this week is saved, so the trend compares against prior weeks only
  const stats = computeWeekStats(inboxLog.results, completedTasks, now);
  const history = getHistory(stats.weekEnding);

  await postWeeklyDigest({
    stats,
    history,
    completedTasks,
    projects: projects.results,
    openAdmin: openAdmin.results,
    needsReview: needsReview.results,
    upcomingEvents,
    createdTasks: created,
    now
  });

  try {
    saveWeekStats(stats);
    console.log('Saved weekly stats');
  } catch (error) {
    console.error('Failed to save weekly stats:', error.message);
  }

  const deleted = await deleteOldCompletedTasks(7);
  console.log(`Weekly run complete: created ${created.length} task(s), cleaned up ${deleted} completed task(s)`);
  return { created, deleted };
};

const postWeeklyDigest = async (data) => {
  try {
    const text = formatWeeklyDigest({ ...data, userName: getUserName() });
    const config = getSlackConfig();
    await getApp().client.chat.postMessage({
      channel: config.weeklyDigestChannel || 'weekly-digest',
      text,
      username: 'Weekly Digest',
      icon_emoji: ':date:'
    });
    console.log('Posted weekly digest to Slack');
  } catch (error) {
    console.error('Failed to post weekly digest to Slack:', error.message);
  }
};

// Allow running directly for testing
if (require.main === module) {
  const { startApp } = require('../slack/client');
  startApp()
    .then(() => runWeeklyDigest())
    .then(() => process.exit(0))
    .catch(err => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = {
  runWeeklyDigest,
  nextMonday
};
