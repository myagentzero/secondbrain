const { startApp } = require('./slack/client');
const { setupHandlers } = require('./slack/handlers');
const { warmUp: warmUpSpelling } = require('./text/cleanup');
const { loadConfig } = require('./config');

// The scheduler (daily/weekly planning, digests, maintenance, calendar sync) and the Google
// Calendar login are off unless credentials.json has "scheduler": { "enabled": true }. Until the
// Echo replaces the other deployment, running them here would duplicate its Google Tasks, digests
// and Notion cleanup.
const schedulerEnabled = () => loadConfig().scheduler?.enabled === true;

const main = async () => {
  console.log('Starting Second Brain...');

  const scheduling = schedulerEnabled();

  // Pre-authorize Google Calendar (will prompt if needed)
  if (scheduling) {
    try {
      await require('./calendar/events').authorize();
      console.log('Google Calendar authorized');
    } catch (error) {
      console.warn('Google Calendar auth failed (calendar events will be skipped):', error.message);
    }
  }

  // Start Slack bot
  await startApp();
  console.log('Slack bot started');

  // Load the spelling dictionary before captures arrive (a second or two on a Pi)
  try {
    const started = Date.now();
    warmUpSpelling();
    console.log(`Spelling dictionary loaded in ${Date.now() - started}ms`);
  } catch (error) {
    console.warn('Spelling dictionary failed to load (captures are saved as typed):', error.message);
  }

  // Setup message handlers
  setupHandlers();
  console.log('Message handlers registered');

  // Start scheduled tasks
  if (scheduling) {
    require('./scheduler').startScheduler();
  } else {
    console.log('Scheduler disabled (digests, task planning, maintenance, calendar sync): capture only');
  }

  console.log('Second Brain is running!');
  console.log('');
  console.log('Listening for messages in the channel named by slack.secondbrainChannel');
  console.log('Press Ctrl+C to stop');
};

// Handle graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down...');
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\nShutting down...');
  process.exit(0);
});

main().catch(error => {
  console.error('Failed to start Second Brain:', error);
  process.exit(1);
});
