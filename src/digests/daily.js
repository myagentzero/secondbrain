// Daily run (5am weekdays): pick today's tasks by rule, create them in Google Tasks, then post a
// rule-based digest to Slack (src/digests/slackDigest.js). No LLM. Each task's notes are its
// record's name, which is how maintenance later closes the record when the task is completed.

const {
  queryActiveProjects,
  queryPeopleWithFollowUps,
  queryOverdueAdmin,
  activateInboxLogEntries,
  updateProjectsEntry,
  updatePeopleEntry,
  updateAdminEntry
} = require('../notion/databases');
const { createTasksFromPlan, listTasks, listCompletedTasks } = require('../tasks/tasks');
const { planDailyTasks } = require('./planner');
const { formatDailyDigest } = require('./slackDigest');
const { getApp } = require('../slack/client');
const { getSlackConfig, getUserName } = require('../config');

const DAILY_TASK_LIMIT = 3;

const UPDATERS = {
  admin: updateAdminEntry,
  projects: updateProjectsEntry,
  people: updatePeopleEntry
};

// Queries are capped; say so in the logs when rows are dropped
const warnIfTruncated = (label, response) => {
  if (response.has_more) console.warn(`Daily run: ${label} truncated to ${response.results.length} rows`);
};

// A record becomes Active once it has a Google Task
const activateTaskedRecords = async (createdTasks) => {
  for (const task of createdTasks) {
    const updater = UPDATERS[task.kind];
    if (!task.sourceId || !updater) continue;
    try {
      await updater(task.sourceId, { status: 'Active' });
      const rows = await activateInboxLogEntries(task.sourceId);
      console.log(`Marked ${task.sourceId} Active (${rows} Inbox Log row(s))`);
    } catch (error) {
      console.error(`Failed to mark ${task.sourceId} Active:`, error.message);
    }
  }
};

const runDailyDigest = async () => {
  console.log('Running daily task planning...');

  const [projects, people, dueAdmin, openTasks, completedTasks] = await Promise.all([
    queryActiveProjects(),
    queryPeopleWithFollowUps(),
    queryOverdueAdmin(),
    listTasks(),
    listCompletedTasks(3).catch(error => {
      console.error('Could not list completed tasks for the digest:', error.message);
      return [];
    })
  ]);

  [['projects', projects], ['people', people], ['due admin tasks', dueAdmin]]
    .forEach(([label, response]) => warnIfTruncated(label, response));

  console.log(`Found ${dueAdmin.results.length} due admin tasks, ${projects.results.length} projects, ${people.results.length} people, ${openTasks.length} open Google Tasks`);

  const plan = planDailyTasks({
    dueAdmin: dueAdmin.results,
    projects: projects.results,
    people: people.results,
    openTasks,
    limit: DAILY_TASK_LIMIT
  });

  const created = plan.length ? await createTasksFromPlan(plan, { openTasks }) : [];
  await activateTaskedRecords(created);

  // The Slack post comes last and can't undo the tasks: a failure is logged, not thrown
  await postDailyDigest({
    createdTasks: created,
    openTasks,
    people: people.results,
    dueAdmin: dueAdmin.results,
    projects: projects.results,
    completedTasks
  });

  console.log(`Daily run complete: created ${created.length} task(s)`);
  return { created };
};

const postDailyDigest = async (data) => {
  try {
    const text = formatDailyDigest({ ...data, userName: getUserName() });
    const config = getSlackConfig();
    await getApp().client.chat.postMessage({
      channel: config.dailyDigestChannel || 'daily-digest',
      text,
      username: 'Daily Digest',
      icon_emoji: ':date:'
    });
    console.log('Posted daily digest to Slack');
  } catch (error) {
    console.error('Failed to post daily digest to Slack:', error.message);
  }
};

// Allow running directly for testing
if (require.main === module) {
  const { startApp } = require('../slack/client');
  startApp()
    .then(runDailyDigest)
    .then(() => process.exit(0))
    .catch(err => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = {
  runDailyDigest,
  activateTaskedRecords
};
