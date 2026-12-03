# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

Second Brain is a productivity system that captures thoughts from Slack, classifies them with a small fine-tuned model running locally (llama-server on the Echo Dot), and stores them in Notion databases. Text cleanup and due-date parsing are rule-based, not LLM. It also syncs events from Outlook/Google calendars and creates Google Tasks daily and weekly from the Notion records. No cloud LLM is used.

## Setup and Configuration

### Initial Setup
1. Copy `credentials.template.json` to `credentials.json`
2. Configure all required credentials (see Prerequisites section in README)

### Required Credentials
- **Slack**: Bot Token (`xoxb-...`) and App Token (`xapp-...`) for Socket Mode
- **Notion**: Integration token and database IDs (4 databases needed)
- **Google**: OAuth credentials for Calendar & Tasks APIs
- **Local model**: `localModel.baseUrl` (llama-server, default `http://127.0.0.1:8090`) and optional `timeoutMs`
- **Scheduler**: `scheduler.enabled` (default `false`). See the Scheduler section

### First Run
```bash
npm install
npm run brain
```
On first run with Google APIs, follow the OAuth flow to authorize.

## Common Commands

```bash
npm run brain      # Run main service (Slack bot; plus the scheduler when scheduler.enabled is true)
npm run daily      # Run daily task planning manually (creates Google Tasks)
npm run weekly     # Run weekly task planning manually (creates Google Tasks)
npm test           # Unit tests (node:test)
npm run maintenance # Run daily maintenance tasks
npm run maintenance cleanup # Run weekly orphan cleanup
npm run sync -- 1  # Sync calendar 1 day ahead
```

## Architecture

```
src/
├── index.js              # Main entry point (starts Slack bot; scheduler only if scheduler.enabled)
├── config.js             # Load credentials from credentials.json
├── scheduler.js          # node-cron task scheduler (loaded only when scheduler.enabled)
├── echo/
│   └── ring.js           # "ring ..." Slack commands: validates words, runs echo-ring locally
├── slack/
│   ├── client.js         # Slack Bolt setup (Socket Mode)
│   ├── channel.js        # Resolves slack.secondbrainChannel to an ID; handlers ignore every other channel
│   ├── help.js           # "help" reply text
│   └── handlers.js       # Message handlers (capture, fix, update, help, ring)
├── notion/
│   ├── client.js         # Notion API client
│   └── databases.js      # CRUD operations for 4 databases
├── time.js               # Phoenix YYYY-MM-DD helpers (locale-independent)
├── capture/
│   └── categorize.js     # Capture pipeline: cleanup -> due date -> local model -> record fields
├── text/
│   ├── cleanup.js        # Capture correction (spelling + capitalisation), filler stripping (no LLM)
│   ├── dates.js          # Due dates with chrono-node (no LLM)
│   └── dictionary/       # SymSpell frequency dictionary (en-40k, MIT)
├── llm/
│   └── local.js          # llama-server client: grammar-constrained label + confidence
├── calendar/
│   ├── events.js         # Google Calendar event creation
│   ├── sync.js           # Calendar sync from Outlook/shared calendars
│   └── timeUtility.js    # Timezone conversion utilities
├── tasks/
│   └── tasks.js          # Google Tasks CRUD
└── digests/
    ├── daily.js          # Daily task planning (Google Tasks)
    ├── weekly.js         # Weekly task planning, stats, old-task cleanup
    ├── weeklyStats.js    # Rolling 5-week stats store
    ├── planner.js        # Rule-based task selection + completed-task matching
    ├── slackDigest.js    # Rule-based daily/weekly Slack digest text
    ├── format.js         # Notion property readers
    └── maintenance.js    # Cleanup and maintenance tasks
scripts/
├── echo-ring/echo-ring   # Python, runs on the Echo: light ring colours, effects, brightness
└── openrc/secondbrain    # OpenRC init script for running the bot on the Echo
training/                 # Export, fine-tune and evaluate the classifier (see training/README.md)
```

## Core Components

**src/slack/handlers.js** - Message handlers for:
- Capturing messages from the one channel named by `slack.secondbrainChannel` only (`src/slack/channel.js` resolves the name to an ID, needs `channels:read`, and `groups:read` for a private channel). Messages in any other channel or DM the bot is in are ignored, and if the channel can't be resolved nothing is handled. This is what lets the Pi bot and the Echo bot run side by side
- `help` lists the commands; `ring ...` drives the Echo light ring (both are answered before capture)
- Correcting each capture first (`correctCapture`: Slack entities decoded, typos fixed, sentence/day/month/"I" capitalised; wording kept). The corrected text is the Inbox Log's Original Text
- Then stripping filler prefixes, extracting a due date (chrono-node), and classifying with the local model (people/projects/admin, confidence > 0.6). Record fields (name, person, next action, notes) are built by rule in `src/capture/categorize.js`
- If the local model is unreachable or below 0.6, the capture is logged as Needs Review and the thread asks for a one-word category; nothing falls back to a cloud LLM
- A capture classified as people whose name already exists updates that People record (merges context/follow-ups/tags; a Done person reopens to Backlog with context and follow-ups replaced) instead of creating a duplicate; the Inbox Log still gets a new row with the new Slack Thread TS
- "fix:" replies for re-categorization
- "update:" replies for status changes

**src/notion/databases.js** - Manages:
- Inbox Log (audit trail of all captures)
- People, Projects, Admin databases
- CRUD operations and field updates

**src/digests/daily.js** - Daily task planning at 5am (weekdays only), no LLM:
- Picks up to 3 records by rule (`planDailyTasks`): admin due today/overdue/undated (soonest first), then project next actions (least recently touched), then people follow-ups; Backlog before Active; skips records that already have an open task
- Creates the Google Tasks (skipped when 5+ are already open), then marks each source record (and all its Backlog Inbox Log rows) Active
- **Each task's notes (description) is exactly the record's Name**, which is also the Inbox Log Destination Name
- Then posts a rule-based digest to `slack.dailyDigestChannel` (`formatDailyDigest` in `src/digests/slackDigest.js`), in main's layout: Top Actions Today (new + open tasks), People to Connect With, Watch Out For (overdue admin, projects untouched 7+ days), One Small Win (latest completed task). A Slack failure is logged and doesn't undo the tasks

**src/digests/weekly.js** - Weekly task planning at 8pm Sunday, no LLM:
- Creates up to 5 Google Tasks (`planWeeklyTasks`): a "Review N captures in Needs Review" task if any wait, Backlog admin due in the next 7 days (on their due dates), and projects untouched for 14+ days (on Monday). Blocked projects are skipped
- Posts a rule-based weekly review to `slack.weeklyDigestChannel` (`formatWeeklyDigest`): Quick Stats vs. the prior-week average, What Moved Forward, Open Loops, Needs Review, Week Ahead: Meetings (calendar), Patterns I Notice (only when the numbers support one), Suggested Focus (the tasks just created)
- Cleans up old completed tasks (>7 days)
- Records weekly stats (captures by category, tasks completed) in `data/weekly-stats.json` (gitignored) via `src/digests/weeklyStats.js`

**src/digests/maintenance.js** - Maintenance tasks:
- **Daily**: Auto-closes open Inbox Log rows whose Destination Name exactly equals a recently completed task's notes (`matchCompletedTasks`), and their records. No LLM
- **Weekly**: Orphan cleanup — archives records from People/Projects/Admin tables that aren't referenced in Inbox Log

**src/calendar/sync.js** - Calendar sync logic:
- Fetches events from shared Google calendars
- Downloads and parses Outlook ICS feeds
- Deduplicates by title and start time
- Inserts with color coding (COLOR_ID = 8)
- Marks canceled events with "Canceled: " prefix
- Rate limited (1500ms between API calls)

**src/calendar/timeUtility.js** - Timezone utilities:
- Converts Windows to IANA timezone format
- Handles "floating" timezone events (MST offset)
- Defaults to America/Phoenix

## Scheduler

**Off by default.** `src/index.js` starts the scheduler, and does the Google Calendar OAuth check, only when `credentials.json` has `"scheduler": { "enabled": true }`. Otherwise the bot is capture-only: Slack capture, the local classifier, Notion filing, `fix:`/`update:` replies and `ring` commands. The scheduler and calendar modules aren't even loaded then, which saves memory on the Echo. This keeps the Echo's bot from duplicating Google Tasks, digests and Notion cleanup while the Raspberry Pi deployment (main branch) still does them. Enable it only once the Pi is retired.

When enabled, the scheduler (node-cron) manages these tasks in America/Phoenix timezone:

- **4:30 AM (every day), 12:05 PM and 4:05 PM (Mon-Fri)**: Daily maintenance (auto-close items whose Google Task was completed)
- **5:00 AM (Mon-Fri)**: Daily task planning
- **8:00 PM (Sundays)**: Weekly orphan cleanup + weekly task planning
- **7am-3pm (weekdays, hourly)**: Calendar sync (1 day ahead)
- **4pm, 5pm, 6pm (Mon-Thu)**: Calendar sync (2 days ahead)
- **4pm (Fridays)**: Calendar sync (4 days ahead, covers weekend)

## Echo Dot (running the bot on the Echo)

- `scripts/openrc/secondbrain` is the init script: `sudo install -m 755 scripts/openrc/secondbrain /etc/init.d/secondbrain`, then `rc-service secondbrain start`. It runs `node src/index.js` from `/srv/secondbrain` as `admin` under supervise-daemon, logs to syslog (`logread | grep secondbrain`), and refuses to start without `credentials.json` and `node_modules`. It is not enabled at boot until `rc-update add secondbrain default`
- Use a separate Slack app and channel for the Echo while the Pi still runs. Each bot only handles its own configured channel, so inviting both bots to one channel is still a mistake (both would answer there), but a bot sitting in another channel no longer causes cross-talk. Both write to the same Notion databases unless the Echo gets its own
- `ring green|red|#rrggbb`, `ring rainbow`, `ring pulse <colour>`, `ring brightness <0-100|auto>`, `ring off` in Slack are intercepted before capture and run `echo-ring` (installed at `/usr/local/bin/echo-ring`, source in `scripts/echo-ring/`) locally, so they only work when the bot runs on the Echo. Arguments are strictly validated and passed without a shell. `echo-ring` drives `biscuit-ring` through its control FIFO as an `fx_ring` animation (layer 0, so volume/voice still show on top); effects live in `/run` and don't survive a reboot, but a fixed brightness does (`/opt/persist`)
- `alarm <time>` (e.g. `alarm 6:30`, `alarm 6:30pm`), `alarms`, `alarm cancel`, `alarm stop`, `alarm snooze` in Slack are also intercepted before capture. `src/echo/alarm.js` keeps pending alarms in `data/alarms.json`, re-arms them at startup, and rings through `echo-alarm play` (installed at `/usr/local/bin/echo-alarm`, source in `scripts/echo-alarm/`), which loops the stock melodic alert (or a synth tone) through `paplay` for 3 minutes. The bot runs it via `sudo -n` because PipeWire's socket (`/run/pipewire/pulse`) is root-only. If the player fails, `echo-alarm` exits 1 and the bot posts a warning in Slack.
  - While sounding: a **short press** on the Echo's Action button (`/dev/input/event1`) or `alarm stop` turns it off.
  - A **long press (>= 1s)** on the Action button or `alarm snooze` / `snooze` in Slack sleeps it for 9 minutes.
  - Times are the Echo's local clock (`/etc/timezone`), not Phoenix. The volume is not changed by the bot: set it on the Echo beforehand

## Notion Database Schema

All databases have "Last Touched" date field and are linked from Inbox Log.

- **Inbox Log**: Original Text, Filed-To, Destination Name, Confidence, Status, Slack Thread TS, Created, Created by
- **People**: Name, Status (Backlog/Active/Needs Review/Done), Context, Follow-ups, Tags
- **Projects**: Name, Status (Backlog/Active/Blocked/Done), Next Action, Due Date, Notes, Tags
- **Admin**: Name, Status (Backlog/Active/Done), Notes, Due Date, Created, Last Touched

## Status Lifecycle

New captures start as **Backlog** (Inbox Log, People, Projects, Admin). A record becomes **Active** only when the daily or weekly run creates a Google Task for it (via the plan's `sourceId`). Blocked/Done work as before.

## Important Notes

- Token files (`token.json`, `credentials.json`) are gitignored for security
- Slack bot uses Socket Mode (xapp token) for reliable connection
- Digests are rule-based on purpose: SmolLM2-135M/360M were benchmarked on the Echo writing digest sections and got 2 of 12 right, and the 360M model doesn't fit in RAM beside the classifier (training/DIGESTS.md). Don't route digest text through the local model
- The classifier runs on the Echo (`rc-service llama-server`), model `/var/lib/llama-server/models/secondbrain-135m-q8_0.gguf`. Use Q8_0: Q4_0 degrades it badly. `SYSTEM_PROMPT` in `src/llm/local.js` must match the prompt in `training/train.py`
- Destination Name is written from the stored Notion Name (`storedName` in handlers.js) so task notes, Name and Destination Name always match
- Spelling never learns from captures; work vocabulary is the hand-curated `PROTECTED_WORDS` in `src/text/cleanup.js`, and capitalised words are only corrected to it, so names are never "fixed". The index is built at startup (~125 MB for 80k words); `spelling.maxWords` in credentials.json (e.g. 40000) trades accuracy for memory. If correction throws, the capture is saved as typed
- Dates go through `src/time.js`: Alpine's Node has English-US locale data only, so `toLocaleDateString('en-CA')` is not YYYY-MM-DD there
- All scheduled tasks use America/Phoenix timezone
- Confidence threshold for categorization is 0.6 (60%)
- Events synced with COLOR_ID = 8 for visual identification
- Weekly orphan cleanup ensures referential integrity: records are archived if not linked from Inbox Log