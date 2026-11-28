# Second Brain

A self-hosted productivity system that captures thoughts from Slack, classifies them with a small local model, and stores them in Notion databases. Everything runs on an Echo Dot 2nd gen (postmarketOS); no cloud LLM is used.

## Features

- **Capture**: Listen for messages in `#secondbrain` Slack channel
- **Clean up**: Strip filler prefixes ("note:", "remind me to") and fix typos, without an LLM
- **Dates**: Extract natural-language due dates ("by Friday", "before 09/04/2026") with chrono-node
- **Categorize**: A fine-tuned SmolLM2-135M on the Echo classifies into people/projects/admin (confidence > 0.6); anything unsure goes to Needs Review
- **Store**: Create entries in appropriate Notion database + Inbox Log audit trail
- **Correct**: Handle "fix:" and "update:" replies to re-categorize or change status
- **Plan**: Daily (5am weekdays) and weekly (Sunday 8pm) runs create Google Tasks from the Notion records, by rule
- **Digest**: Each run also posts a digest to Slack, built from the data by rule (no model) in the familiar daily/weekly layout
- **Close**: A completed Google Task closes its Notion record; the task description is the record's name, so matching is exact

## Stack

| Layer | Tool | Cost |
|-------|------|------|
| Capture | Slack `#secondbrain` channel | Free |
| Automation | Node.js on an Echo Dot 2nd gen (postmarketOS) | $0 |
| Storage | Notion (4 databases) | Free |
| AI | Fine-tuned SmolLM2-135M on llama-server, on the same Echo | $0 |
| Delivery | Google Tasks | Free |

## Setup

### Prerequisites

1. Slack workspace with bot permissions
2. Notion integration with database access
3. The local classifier running under llama-server (see Local Model Setup)
4. Google Cloud project with Calendar/Task API enabled

### Configuration

1. Copy `credentials.template.json` to `credentials.json`
2. Fill in all required credentials (see sections below)

### Google API Setup

1. Visit https://console.cloud.google.com/
2. Create a new project
3. Enable Google Calendar API
4. Create OAuth 2.0 credentials
5. Download credentials and add to `credentials.json` under `installed`

### Slack App Setup

1. Go to https://api.slack.com/apps and create new app
2. Enable Socket Mode (Settings > Socket Mode > Enable)
3. Add Bot Token Scopes: `channels:history`, `channels:read`, `chat:write`, `reactions:write`
   (for a private channel also `groups:history` and `groups:read`)
   The bot only handles messages in the channel named by `slack.secondbrainChannel`; it ignores every other channel it is invited to. Type `help` there for the commands.
4. Install to workspace
5. Copy Bot Token (`xoxb-...`) and App Token (`xapp-...`) to `credentials.json`

### Notion Setup

1. Go to https://www.notion.so/my-integrations
2. Create new integration with read/write access
3. Create 4 databases: Inbox Log, Admin, Projects, People
4. Share each database with the integration
5. Copy integration token and database IDs to `credentials.json`

### Local Model Setup

The classifier runs under llama-server on the Echo (see `training/README.md` to build the model):

1. `sudo apk add llama-server` and copy the model to `/var/lib/llama-server/models/secondbrain-135m-q8_0.gguf`
2. In `/etc/conf.d/llama-server`: `command_args="-m /var/lib/llama-server/models/secondbrain-135m-q8_0.gguf --host 127.0.0.1 --port 8090 -t 3 -c 1024 -np 1 --no-webui"`
3. `sudo rc-update add llama-server default && sudo rc-service llama-server start`
4. Set `localModel.baseUrl` in `credentials.json` (default `http://127.0.0.1:8090`)

## Running

```bash
# Install dependencies
npm install

# Run Second Brain service (Slack bot + scheduler)
npm run brain

# CLI for calendar and tasks (Google Workspace integration)
npm run gws-calendar -- agenda                              # Show today's agenda
npm run gws-calendar -- agenda --days 3                     # Show next 3 days
npm run gws-calendar -- add-event "Title" "2026-05-11 09:00" "2026-05-11 10:00"
npm run gws-calendar -- tasks                               # List open tasks
npm run gws-calendar -- complete <taskId>                   # Mark task as complete
npm run gws-calendar -- sync 1                              # Sync calendar 1 day ahead

# Run calendar sync manually (max 4 days)
npm run sync -- 1    # sync 1 day ahead
npm run sync -- 4    # sync 4 days (weekend coverage, maximum allowed)

# Run task planning manually (creates Google Tasks)
npm run daily
npm run weekly

# Unit tests
npm test

# Run maintenance tasks manually
npm run maintenance
```

## Systemd Service (Raspberry Pi)

```bash
# Copy service file
sudo cp secondbrain.service /etc/systemd/system/

# Enable and start
sudo systemctl enable secondbrain
sudo systemctl start secondbrain

# View logs
journalctl -u secondbrain -f

# Restart after changes
sudo systemctl restart secondbrain
```

## Usage

### Capturing Items

Send a message to `#secondbrain`:
```
Met with Sarah from marketing, she mentioned the Q2 budget review is coming up
```

The bot will:
1. Clean up the text and pull out a due date, if any
2. Classify it with the local model (e.g., "people")
3. Build the record's fields by rule (person's name, next action, notes)
4. Create a Notion entry and reply with confirmation

If the model is unreachable or unsure, it saves the capture as Needs Review and asks you to reply with one word.

### Correcting Classifications

Reply in the capture's thread with one word:
- a destination (`people`, `projects`, `admin`) to re-categorize
- a status (`backlog`, `active`, `blocked`, `done`) to change it

Corrections update the Inbox Log, so they become training data the next time the model is retrained (see `training/README.md`).

## Architecture

```
src/
├── index.js              # Main entry point (starts Slack bot + scheduler)
├── cli.js                # CLI tool for manual calendar/task operations
├── config.js             # Load credentials from credentials.json
├── scheduler.js          # node-cron for scheduled tasks (America/Phoenix tz)
├── slack/
│   ├── client.js         # Slack Bolt setup (Socket Mode)
│   └── handlers.js       # Message handlers (capture, fix, update)
├── notion/
│   ├── client.js         # Notion API client
│   └── databases.js      # CRUD for all 4 databases + Inbox Log
├── time.js               # Phoenix date helpers
├── capture/
│   └── categorize.js     # Cleanup -> due date -> local model -> record fields
├── text/
│   ├── cleanup.js        # Filler prefixes + typo correction (SymSpell)
│   └── dates.js          # Due dates (chrono-node)
├── llm/
│   └── local.js          # llama-server client (the classifier)
├── calendar/
│   ├── events.js         # Google Calendar event creation & agenda retrieval
│   ├── sync.js           # Calendar sync from Outlook/shared calendars
│   └── timeUtility.js    # Timezone conversion utilities
├── tasks/
│   └── tasks.js          # Google Tasks CRUD + cleanup + completion
└── digests/
    ├── planner.js        # Which records become tasks; completed-task matching
    ├── daily.js          # Daily task planning (5am, Mon-Fri)
    ├── weekly.js         # Weekly task planning (Sunday 8pm)
    └── maintenance.js    # Auto-close + cleanup (4:30am daily, noon and 4pm weekdays)
training/                 # Retrain the classifier from your Notion data
```

## CLI Tool

The `gws-calendar` CLI provides quick access to calendar and task operations:

```bash
# Show your agenda
npm run gws-calendar -- agenda              # Today
npm run gws-calendar -- agenda --days 7     # Next 7 days

# Create calendar events (times in Phoenix timezone)
npm run gws-calendar -- add-event "Meeting" "2026-05-11 14:00" "2026-05-11 15:00"
npm run gws-calendar -- add-event "Lunch" "2026-05-11 12:00" "2026-05-11 13:00" "With team"

# Manage Google Tasks
npm run gws-calendar -- tasks               # List open tasks
npm run gws-calendar -- complete abc123     # Mark task as done

# Sync calendar events
npm run gws-calendar -- sync 3               # Sync 3 days ahead
```

All times are in Phoenix timezone (UTC-7, no DST).

## Google Tasks Integration

No model writes a digest. The daily and weekly runs choose records by rule, create Google Tasks for them, then post a rule-based digest to Slack (`#daily-digest` / `#weekly-digest`). A local model was tried for the write-up and got 2 of 12 sections right (see `training/DIGESTS.md`).

### Daily (5am, Mon-Fri)
Up to 3 tasks: admin due today, overdue or undated (soonest first), then project next actions (least recently touched first), then people follow-ups. Backlog records come before Active ones. A record that already has an open task is skipped, and nothing is created while 5 or more tasks are open.

### Weekly (Sunday 8pm)
Up to 5 tasks: one to review captures waiting in Needs Review, Backlog admin due in the next 7 days (on their due dates), and projects untouched for 14+ days (on Monday). It also records the week's stats and deletes completed tasks older than 7 days.

### Task Lifecycle
1. A run creates a Google Task whose **description is exactly the record's name** (also the Inbox Log "Destination Name"), and marks the record Active
2. You complete the task in Google Tasks
3. Maintenance (4:30am daily, noon and 4pm weekdays) finds completed tasks whose description matches an open record's name, and marks the record and its Inbox Log rows Done
4. Completed tasks older than 7 days are deleted on Sunday

Editing a task's description breaks its link to the record; edit the title instead.

## Notion Database Schema

### Inbox Log
- Original Text (title)
- Filed-To (select)
- Destination Name (text)
- Destination URL (url)
- Notion Record ID (text)
- Confidence (number)
- Status (select)
- Slack Thread TS (text)
- Created (date)
- Created by (select, set to the app name: secondbrain)

### People
- Name (title)
- Context (text)
- Follow-ups (text)
- Tags (multi-select)
- Last Touched (date)

### Projects
- Name (title)
- Status (select: Backlog/Active/Blocked/Done)
- Next Action (text)
- Due Date (date)
- Notes (text)
- Tags (multi-select)
- Last Touched (date)

### Admin
- Name (title)
- Status (select: Backlog/Active/Done)
- Notes (text)
- Due Date (date)
- Created (date)

## Calendar Sync

Copy events from an Outlook or Google shared calendar to your primary Google Calendar. Managed by the scheduler with the following schedule (all times in America/Phoenix timezone):

- **Weekdays 7am-3pm** (hourly): sync 1 day ahead
- **Mon-Thu 4pm**: sync 2 days ahead
- **Friday 4pm**: sync 4 days ahead (covers the weekend)

Features:
- Fetches events from shared Google calendars and Outlook ICS feeds
- Deduplicates by event title and start time
- Marks canceled events with "Canceled: " prefix (not deleted)
- Color codes synced events (COLOR_ID = 8)
- Rate limited to 1500ms between API calls
- Timezone-aware (converts Windows to IANA format)

```bash
# Manual sync (maximum 4 days)
npm run sync -- 4
```

Note: Manual sync is limited to a maximum of 4 days. Values above 4 will be automatically capped.

## Scheduler

All scheduled tasks run in America/Phoenix timezone:

| Time | Frequency | Task | Details |
|------|-----------|------|---------|
| 4:30 AM, 12:00 PM, 4:00 PM | Every day | Maintenance | Auto-close items whose Google Task was completed |
| 5:00 AM | Mon-Fri | Daily task planning | Create up to 3 Google Tasks, post the daily digest to Slack |
| 8:00 PM | Sunday | Orphan cleanup + weekly task planning | Create next week's tasks, post the weekly review, record stats, delete old completed tasks |
| 7am-3pm | Weekdays | Calendar sync | Sync 1 day ahead (hourly) |
| 4:00 PM | Mon-Thu | Calendar sync | Sync 2 days ahead |
| 4:00 PM | Friday | Calendar sync | Sync 4 days ahead (weekend coverage) |
