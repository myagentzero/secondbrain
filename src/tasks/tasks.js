const { google } = require('googleapis');
const { authorize } = require('../calendar/events');

const RATE_LIMIT_MS = 500;
const MAX_OPEN_TASKS = 5;

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// Google Tasks returns 20 items per page by default, so always follow pageToken
const listAllTasks = async (params) => {
  const auth = await authorize();
  const tasks = google.tasks({ version: 'v1', auth });

  const items = [];
  let pageToken;

  do {
    const result = await tasks.tasks.list({ tasklist: '@default', maxResults: 100, pageToken, ...params });
    items.push(...(result.data.items || []));
    pageToken = result.data.nextPageToken;
  } while (pageToken);

  return items;
};

// List existing incomplete tasks from default task list
const listTasks = () => listAllTasks({ showCompleted: false, showHidden: false });

// List completed tasks from default task list
// Optional `days` parameter filters to tasks completed within the last N days (server-side)
const listCompletedTasks = async (days) => {
  const params = {
    showCompleted: true,
    showHidden: true
  };

  if (days) {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    params.completedMin = cutoff.toISOString();
  }

  const items = await listAllTasks(params);
  return items.filter(t => t.status === 'completed');
};

// Get completed tasks older than specified days
const getOldCompletedTasks = async (daysOld = 7) => {
  const completedTasks = await listCompletedTasks();
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - daysOld);

  return completedTasks.filter(task => {
    // task.completed is the timestamp when marked complete
    const completedDate = new Date(task.completed);
    return completedDate < cutoffDate;
  });
};

// Mark a task as completed
const completeTask = async (taskId) => {
  const auth = await authorize();
  const tasks = google.tasks({ version: 'v1', auth });

  return new Promise((resolve, reject) => {
    tasks.tasks.patch({
      tasklist: '@default',
      task: taskId,
      resource: { status: 'completed', completed: new Date().toISOString() }
    }, (err, result) => {
      if (err) reject(err);
      else resolve(result.data);
    });
  });
};

// Delete a single task by ID
const deleteTask = async (taskId) => {
  const auth = await authorize();
  const tasks = google.tasks({ version: 'v1', auth });

  return new Promise((resolve, reject) => {
    tasks.tasks.delete({
      tasklist: '@default',
      task: taskId
    }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
};

// Delete completed tasks older than specified days
const deleteOldCompletedTasks = async (daysOld = 7) => {
  const oldTasks = await getOldCompletedTasks(daysOld);
  let deleted = 0;

  for (const task of oldTasks) {
    await deleteTask(task.id);
    console.log(`Deleted old completed task: ${task.title}`);
    deleted++;
    if (oldTasks.indexOf(task) < oldTasks.length - 1) {
      await sleep(RATE_LIMIT_MS);
    }
  }

  console.log(`Deleted ${deleted} completed tasks older than ${daysOld} days`);
  return deleted;
};

// Create a single Google Task
const createTask = async ({ title, notes, due }) => {
  const auth = await authorize();
  const tasks = google.tasks({ version: 'v1', auth });

  const date = new Date();
  date.setHours(12, 0, 0, 0);

  const task = {
    title,
    notes,
    due: due ? (/^\d{4}-\d{2}-\d{2}$/.test(due) ? `${due}T00:00:00.000Z` : new Date(due).toISOString()) : date.toISOString()
  };

  return new Promise((resolve, reject) => {
    tasks.tasks.insert({
      tasklist: '@default',
      resource: task
    }, (err, result) => {
      if (err) {
        reject(err);
      } else {
        resolve(result.data);
      }
    });
  });
};

// Create tasks from a plan (src/digests/planner.js). Skips everything when `maxOpen` or more tasks
// are already open, so an ignored list doesn't keep growing; pass maxOpen: Infinity to always create.
const createTasksFromPlan = async (plan, { maxOpen = MAX_OPEN_TASKS, openTasks } = {}) => {
  const open = openTasks || await listTasks();
  if (open.length >= maxOpen) {
    console.log(`Skipping task creation: ${open.length} open tasks (max: ${maxOpen})`);
    return [];
  }

  const results = [];

  for (const [i, item] of plan.entries()) {
    try {
      const result = await createTask({
        title: item.title,
        notes: item.notes || '',
        due: item.due || null
      });
      results.push({ ...result, sourceId: item.sourceId || null, kind: item.kind });
      console.log(`Created task: ${item.title}`);

      if (i < plan.length - 1) {
        await sleep(RATE_LIMIT_MS);
      }
    } catch (error) {
      console.error(`Failed to create task "${item.title}":`, error.message);
    }
  }

  console.log(`Created ${results.length} Google Tasks`);
  return results;
};

module.exports = {
  createTask,
  createTasksFromPlan,
  listTasks,
  listCompletedTasks,
  completeTask,
  deleteOldCompletedTasks
};
