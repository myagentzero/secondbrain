const { getApp } = require('./client');
const { categorizeMessage, reclassifyMessage } = require('../capture/categorize');
const { correctCapture } = require('../text/cleanup');
const { createChannelFilter } = require('./channel');
const { parseRingCommand, runRing } = require('../echo/ring');
const { parseAlarmCommand, handleAlarmCommand } = require('../echo/alarm');
const { isHelpCommand, HELP_TEXT } = require('./help');
const {
  createInboxLogEntry,
  createPeopleEntry,
  findPeopleByName,
  updatePersonFromCapture,
  createProjectsEntry,
  createAdminEntry,
  findInboxLogByThreadTs,
  updateInboxLogEntry,
  archivePage,
  updateProjectsEntry,
  updateAdminEntry,
  updatePeopleEntry
} = require('../notion/databases');

const CONFIDENCE_THRESHOLD = 0.6;

// Text fixes are best-effort: if one throws, log it and carry on with the fallback, so a
// correction bug can never lose a capture
const safely = (fn, fallback) => {
  try {
    return fn();
  } catch (error) {
    console.error('Capture text processing failed, using the text as typed:', error.message);
    return fallback;
  }
};

// The Name stored on a Notion record. The Inbox Log's Destination Name must equal it exactly:
// it is the Google Task description that maintenance matches to close the record.
const storedName = (page, fallback) =>
  (page?.properties?.Name?.title || []).map(t => t.plain_text).join('').trim() || fallback;
const PROCESSING_REACTION = 'hourglass_flowing_sand';
const DONE_REACTION = 'checkered_flag';
const BLOCKED_REACTION = 'no_entry';

const addReaction = async (app, channel, timestamp, name) => {
  try {
    await app.client.reactions.add({ channel, timestamp, name });
  } catch (error) {
    console.log(`Could not add :${name}: reaction:`, error.message);
  }
};

const removeReaction = async (app, channel, timestamp, name) => {
  try {
    await app.client.reactions.remove({ channel, timestamp, name });
  } catch (error) {
    // Nothing to remove is the expected case when the marker was never set
    if (error.data?.error === 'no_reaction') return;
    console.log(`Could not remove :${name}: reaction:`, error.message);
  }
};

// Status keywords mapping (module-level for reuse)
const statuses = {
  'Backlog': ['backlog', 'queue', 'queued', 'someday', 'pending'],
  'Active': ['active', 'open', 'started', 'progress'],
  'Blocked': ['blocked', 'block', 'stuck', 'issue', 'waiting', 'hold'],
  'Done': ['done', 'finish', 'finished', 'complete', 'completed', 'closed'],
};

// Parse one-word reply for status or destination
const parseCorrection = (message) => {
  const word = message.trim().toLowerCase();

  const destinations = {
    'people': ['people', 'person',"employee", "contact"],
    'projects': ['projects', 'project'],
    'admin': ['admin', 'task', 'errand', "todo", "chore"]
  };

  const newDestination = Object.entries(destinations).find(([, kws]) =>
    kws.some(kw => word === kw)
  )?.[0] ?? null;

  const newStatus = Object.entries(statuses).find(([, kws]) =>
    kws.some(kw => word === kw)
  )?.[0] ?? null;

  return { newDestination, newStatus, word };
};

// Create entry in appropriate destination database
const createDestinationEntry = async (destination, data) => {
  switch (destination) {
    case 'people':
      return createPeopleEntry({
        name: data.name,
        status: data.status,
        context: data.context,
        followUps: data.followUps,
        tags: data.tags
      });
    case 'projects':
      return createProjectsEntry({
        name: data.name,
        status: data.status,
        nextAction: data.nextAction,
        dueDate: data.dueDate,
        notes: data.notes,
        tags: data.tags
      });
    case 'admin':
      return createAdminEntry({
        name: data.name,
        notes: data.notes,
        status: data.status,
        dueDate: data.dueDate
      });
    default:
      return null;
  }
};

// File a classified item. A person who already exists is updated instead of duplicated.
// Returns { destEntry, updatedExisting, reopened, status } where status is the record's resulting status.
const fileToDestination = async (destination, data) => {
  if (destination === 'people') {
    const existing = await findPeopleByName(data.name);
    if (existing) {
      const { page, reopened } = await updatePersonFromCapture(existing, data);
      return {
        destEntry: page,
        updatedExisting: true,
        reopened,
        status: reopened ? 'Backlog' : (existing.properties?.Status?.select?.name || data.status)
      };
    }
  }
  const destEntry = await createDestinationEntry(destination, data);
  return { destEntry, updatedExisting: false, reopened: false, status: data.status };
};

const setupHandlers = () => {
  const app = getApp();
  const channelFilter = createChannelFilter(app.client);

  // Resolve the channel now so a bad name shows up at startup (retried on the next message)
  channelFilter.resolve().catch(error => console.error('Could not resolve the Slack channel yet:', error.message));

  // Handle new messages, but only in the configured channel (slack.secondbrainChannel)
  app.message(async ({ message, say }) => {
    // Skip bot messages
    if (message.bot_id) return;

    // Ignore every other channel and DM the bot happens to be in
    if (!(await channelFilter.allows(message.channel))) return;

    // Skip edits, deletions, joins, etc.; only plain user messages (and file shares) are captures
    if (message.subtype && message.subtype !== 'file_share') return;

    const text = message.text || '';
    const lowerText = text.toLowerCase().trim();

    // Commands work at the top level and inside a thread, and answer in the thread they were sent from
    const replyThreadTs = message.thread_ts || message.ts;

    // "help" lists the commands and is never captured
    if (isHelpCommand(text)) {
      await say({ text: HELP_TEXT, thread_ts: replyThreadTs });
      return;
    }

    // "ring green" / "ring rainbow" / "ring off" drive the Echo's light ring and are never captured
    const ringArgs = parseRingCommand(text);
    if (ringArgs) {
      try {
        await say({ text: `:bulb: ${await runRing(ringArgs)}`, thread_ts: replyThreadTs });
      } catch (error) {
        console.error('Echo ring command failed:', error.message);
        await say({ text: `Ring command failed: ${error.message}`, thread_ts: replyThreadTs });
      }
      return;
    }

    // "alarm 6:30" / "alarms" / "alarm cancel" / "alarm stop" drive the Echo's alarm clock and are never captured
    const alarmCommand = parseAlarmCommand(text);
    if (alarmCommand) {
      try {
        const reply = handleAlarmCommand(alarmCommand, { channel: message.channel, threadTs: replyThreadTs });
        await say({ text: `:alarm_clock: ${reply}`, thread_ts: replyThreadTs });
      } catch (error) {
        console.error('Alarm command failed:', error.message);
        await say({ text: `Alarm command failed: ${error.message}`, thread_ts: replyThreadTs });
      }
      return;
    }

    // Any other one-word reply in a thread is a correction to the capture; longer replies are ignored
    if (message.thread_ts && message.thread_ts !== message.ts) {
      if (lowerText.split(/\s+/).length === 1) {
        await handleCorrection(message, say);
      }
      return;
    }

    await addReaction(app, message.channel, message.ts, PROCESSING_REACTION);

    try {
      // Fix spelling and capitalisation first: the corrected text is what the Inbox Log keeps
      // as Original Text. categorizeMessage then strips filler, parses the due date and classifies.
      const captured = safely(() => correctCapture(text), text) || text;
      if (captured !== text) console.log(`Corrected capture: ${JSON.stringify(text)} -> ${JSON.stringify(captured)}`);
      console.log(`Processing message: ${captured.substring(0, 50)}...`);

      // Clean up, extract the due date, and classify with the local model
      const result = await categorizeMessage(captured);
      console.log(`Categorized as ${result.destination} with confidence ${result.confidence}`);

      // Model unreachable, or not confident enough: ask for a one-word category in the thread
      if (result.destination === 'needs_review' || result.confidence < CONFIDENCE_THRESHOLD) {
        await createInboxLogEntry({
          originalText: captured,
          destination: 'needs_review',
          destinationName: result.name,
          confidence: result.confidence,
          status: 'Needs Review',
          slackThreadTs: message.ts,
          filedTo: 'Needs Review'
        });

        const why = result.reason === 'local model unavailable'
          ? "The classifier on the Echo didn't answer, so I've saved this for review."
          : `I'm not sure how to classify this (best guess ${result.destination}, confidence ${result.confidence.toFixed(2)}).`;
        await say({
          text: `${why} Please reply in the thread with one word: a destination (People, Projects, Admin) or a status (Backlog, Active, Blocked, Done).`,
          thread_ts: message.ts
        });
        return;
      }

      const { destEntry, updatedExisting, reopened, status: finalStatus } =
        await fileToDestination(result.destination, result);

      // Create inbox log entry
      await createInboxLogEntry({
        originalText: captured,
        destination: result.destination,
        destinationName: storedName(destEntry, result.name),
        destinationUrl: destEntry ? destEntry.url : null,
        notionRecordId: destEntry ? destEntry.id : null,
        confidence: result.confidence,
        status: finalStatus,
        slackThreadTs: message.ts,
        filedTo: result.destination
      });

      // Reply with confirmation
      let replyText = `Filed as ${result.destination}\n\n*${result.name}*\nConfidence: ${result.confidence.toFixed(2)}`;
      if (result.dueDate) {
        replyText += `\nDue: ${result.dueDate}`;
      }
      if (updatedExisting) {
        replyText += '\nUpdated the existing person';
      }
      if (finalStatus) {
        replyText += `\nStatus: ${finalStatus}${reopened ? ' (reopened from Done)' : ''}`;
      }

      await say({
        text: replyText,
        thread_ts: message.ts
      });

    } catch (error) {
      console.error('Error processing message:', error);
      await say({
        text: `Sorry, I encountered an error processing this message: ${error.message}`,
        thread_ts: message.ts
      });
    } finally {
      await removeReaction(app, message.channel, message.ts, PROCESSING_REACTION);
    }
  });
};

// Handle one-word reply corrections
const handleCorrection = async (message, say) => {
  const app = getApp();
  const text = message.text || '';
  const threadTs = message.thread_ts;

  const parsed = parseCorrection(text);
  if (!parsed.newDestination && !parsed.newStatus) {
    const availableOptions = [
      '*Statuses*: Backlog, Active, Blocked, Done',
      '*Destinations*: People, Projects, Admin'
    ];
    await say({
      text: `I don't recognize "${text}". Available one-word replies:\n\n${availableOptions.join('\n')}`,
      thread_ts: threadTs
    });
    return;
  }

  try {
    // Find the inbox log entry by thread timestamp
    const inboxLogEntry = await findInboxLogByThreadTs(threadTs);
    if (!inboxLogEntry) {
      await say({
        text: 'Could not find the original entry in Inbox Log.',
        thread_ts: threadTs
      });
      return;
    }

    const originalText = inboxLogEntry.properties?.['Original Text']?.title?.[0]?.plain_text || '';
    const currentFiledTo = inboxLogEntry.properties?.['Filed-To']?.select?.name || '';
    const currentStatus = inboxLogEntry.properties?.['Status']?.select?.name || '';
    const notionRecordId = inboxLogEntry.properties?.['Notion Record ID']?.rich_text?.[0]?.plain_text || '';

    // Handle destination change
    if (parsed.newDestination) {
      console.log(`Re-categorizing to ${parsed.newDestination}`);

      // A category update on a "Needs Review" item resolves the review → Backlog
      const resolvedStatus = currentStatus === 'Needs Review' ? 'Backlog' : null;

      // Build the record's fields for the chosen category (no model needed)
      const reclassified = await reclassifyMessage(originalText, parsed.newDestination, resolvedStatus || currentStatus || 'Backlog');

      // Create new entry in destination database
      const { destEntry, updatedExisting, reopened, status: filedStatus } =
        await fileToDestination(parsed.newDestination, reclassified);

      // Update inbox log
      const inboxUpdates = {
        filedTo: parsed.newDestination,
        destinationName: storedName(destEntry, reclassified.name),
        destinationUrl: destEntry ? destEntry.url : null,
        notionRecordId: destEntry ? destEntry.id : null
      };
      // An existing person keeps (or reopens to) their own status; otherwise a resolved review becomes Backlog
      const inboxStatus = updatedExisting ? filedStatus : resolvedStatus;
      if (inboxStatus) {
        inboxUpdates.status = inboxStatus;
      }
      await updateInboxLogEntry(inboxLogEntry.id, inboxUpdates);

      // Archive the old destination entry last, so a failure above leaves it intact.
      // Skip it when it is the person we just updated.
      if (notionRecordId && notionRecordId !== destEntry?.id) {
        try {
          await archivePage(notionRecordId);
        } catch (e) {
          console.log('Could not archive old entry:', e.message);
        }
      }

      const note = updatedExisting
        ? ` (updated the existing person${reopened ? ', reopened from Done' : ''}; status ${filedStatus})`
        : resolvedStatus ? ` (status set to ${resolvedStatus})` : '';
      await say({
        text: `Destination updated to ${parsed.newDestination}${note}`,
        thread_ts: threadTs
      });
      return;
    }

    // Handle status update
    if (parsed.newStatus) {
      console.log(`Updating status to ${parsed.newStatus}`);

      // Update inbox log status
      await updateInboxLogEntry(inboxLogEntry.id, {
        status: parsed.newStatus
      });

      // Update destination record if it exists
      const statusUpdaters = {
        projects: updateProjectsEntry,
        admin: updateAdminEntry,
        people: updatePeopleEntry,
      };
      if (notionRecordId && statusUpdaters[currentFiledTo]) {
        await statusUpdaters[currentFiledTo](notionRecordId, { status: parsed.newStatus });
      }

      // Done adds the same flag the auto-close maintenance uses; any other status clears it
      if (parsed.newStatus === 'Done') {
        await addReaction(app, message.channel, threadTs, DONE_REACTION);
      } else {
        await removeReaction(app, message.channel, threadTs, DONE_REACTION);
      }

      // Blocked adds a marker; any other status clears it
      if (parsed.newStatus === 'Blocked') {
        await addReaction(app, message.channel, threadTs, BLOCKED_REACTION);
      } else {
        await removeReaction(app, message.channel, threadTs, BLOCKED_REACTION);
      }

      await say({
        text: `Status updated to ${parsed.newStatus}`,
        thread_ts: threadTs
      });
      return;
    }

  } catch (error) {
    console.error('Error handling correction:', error);
    await say({
      text: `Error processing correction: ${error.message}`,
      thread_ts: threadTs
    });
  }
};

module.exports = {
  setupHandlers
};
