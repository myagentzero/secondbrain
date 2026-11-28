const fs = require('fs');
const path = require('path');
const { phoenixDate } = require('../time');

const STATS_PATH = path.join(__dirname, '..', '..', 'data', 'weekly-stats.json');
const HISTORY_WEEKS = 5;

// YYYY-MM-DD in Phoenix time; this is the key for the week ending that day
const weekKey = (now = new Date()) => phoenixDate(now);

// Reduce the week's raw data to the numbers we keep long-term
const computeWeekStats = (inboxItems, completedTasks, now = new Date()) => {
  const byCategory = {};
  inboxItems.forEach(item => {
    // Lowercased so 'Admin' and 'admin' don't split into separate buckets
    const cat = (item.properties?.['Filed-To']?.select?.name || 'Unknown').toLowerCase();
    byCategory[cat] = (byCategory[cat] || 0) + 1;
  });

  return {
    weekEnding: weekKey(now),
    captures: inboxItems.length,
    byCategory,
    tasksCompleted: completedTasks.length
  };
};

// Returns all stored weeks, oldest first. Missing or corrupt file means no history.
const loadStats = (filePath = STATS_PATH) => {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed.weeks) ? parsed.weeks : [];
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('Failed to read weekly stats:', err.message);
    return [];
  }
};

// Upsert this week (re-running on the same day overwrites) and keep the newest
// HISTORY_WEEKS prior weeks plus the current one
const saveWeekStats = (stats, filePath = STATS_PATH) => {
  const weeks = loadStats(filePath)
    .filter(w => w.weekEnding !== stats.weekEnding)
    .concat(stats)
    .sort((a, b) => a.weekEnding.localeCompare(b.weekEnding))
    .slice(-(HISTORY_WEEKS + 1));

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ weeks }, null, 2));
  fs.renameSync(tmp, filePath);
  return weeks;
};

// Prior weeks only (excludes the current week's key), oldest first
const getHistory = (currentWeekEnding, filePath = STATS_PATH) =>
  loadStats(filePath)
    .filter(w => w.weekEnding < currentWeekEnding)
    .slice(-HISTORY_WEEKS);

module.exports = {
  STATS_PATH,
  HISTORY_WEEKS,
  weekKey,
  computeWeekStats,
  loadStats,
  saveWeekStats,
  getHistory
};
