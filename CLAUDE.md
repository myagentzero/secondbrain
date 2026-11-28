# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

Second Brain is an AI-powered productivity system that captures thoughts from Slack, categorizes them with Claude, and stores them in Notion databases. It also syncs events from Outlook/Google calendars and generates daily/weekly digests.

## Setup and Configuration

### Initial Setup
1. Copy `credentials.template.json` to `credentials.json`
2. Configure all required credentials (see Prerequisites section in README)

### Required Credentials
- **Slack**: Bot Token (`xoxb-...`) and App Token (`xapp-...`) for Socket Mode
- **Notion**: Integration token and database IDs (4 databases needed)
- **Google**: OAuth credentials for Calendar & Tasks APIs
- **Anthropic**: API key for Claude categorization

### First Run
```bash
npm install
npm run brain
```
On first run with Google APIs, follow the OAuth flow to authorize.

## Common Commands

```bash
npm run brain      # Run main service (Slack bot + scheduler)
npm run daily      # Run daily digest manually
npm run weekly     # Run weekly digest manually
npm run maintenance # Run daily maintenance tasks
npm run maintenance cleanup # Run weekly orphan cleanup
npm run sync -- 1  # Sync calendar 1 day ahead
```

## Architecture

```
src/
├── index.js              # Main entry point (starts Slack bot + scheduler)
├── config.js             # Load credentials from credentials.json
├── scheduler.js          # node-cron task scheduler
├── slack/
│   ├── client.js         # Slack Bolt setup (Socket Mode)
│   └── handlers.js       # Message handlers (capture, fix, update)
├── notion/
│   ├── client.js         # Notion API client
│   └── databases.js      # CRUD operations for 4 databases
├── llm/
│   └── client.js         # LLM abstraction (LiteLLM + Anthropic fallback)
├── claude/
│   └── categorize.js     # Categorization logic and digest prompts
├── text/
│   ├── cleanup.js        # Spelling (SymSpell, 80k dictionary) + capitalisation for captures
│   ├── dates.js          # Natural-language due dates (chrono-node)
│   └── dictionary/       # SymSpell frequency dictionary (en-80k, MIT)
├── time.js               # Locale-independent Phoenix date helpers
├── calendar/
│   ├── events.js         # Google Calendar event creation
│   ├── sync.js           # Calendar sync from Outlook/shared calendars
│   └── timeUtility.js    # Timezone conversion utilities
├── tasks/
│   └── tasks.js          # Google Tasks CRUD
└── digests/
    ├── daily.js          # Daily digest logic
    ├── weekly.js         # Weekly digest logic
    ├── weeklyStats.js    # Rolling 5-week stats store + trend formatting
    ├── format.js         # Shared helpers for building LLM context sections
    ├── memory.js         # agentzero memory store wrapper
    └── maintenance.js    # Cleanup and maintenance tasks
```

## Core Components

**src/slack/handlers.js** - Message handlers for:
- Capturing messages from `#secondbrain` channel
- Correcting each capture first (`correctCapture`: Slack entities decoded, typos fixed, sentence/day/month/"I" capitalised; wording and filler kept). The corrected text is both what Claude classifies and the Inbox Log's Original Text
- Parsing a due date from the corrected text with chrono-node (`parseDueDate`) and passing it to the prompt as `<due_date phrase="...">YYYY-MM-DD</due_date>`; if Claude returns no due date for an admin record, the parsed one is used
- Categorizing with Claude AI (people/projects/admin, confidence > 0.6)
- A capture classified as people whose name already exists updates that People record (merges context/follow-ups/tags; a Done person reopens to Backlog with context and follow-ups replaced) instead of creating a duplicate; the Inbox Log still gets a new row with the new Slack Thread TS
- "fix:" replies for re-categorization
- "update:" replies for status changes

**src/notion/databases.js** - Manages:
- Inbox Log (audit trail of all captures)
- People, Projects, Admin databases
- CRUD operations and field updates

**src/digests/daily.js** - Daily digest at 5am (weekdays only):
- Shows existing incomplete Google Tasks
- Generates Top 3 Actions with Claude, favoring Backlog items
- Creates Google Tasks for suggestions, then marks each source record (and all its Backlog Inbox Log rows) Active
- Posts to Slack

**src/digests/weekly.js** - Weekly digest at 8pm Sunday:
- Analyzes completed tasks from the week
- Generates progress analysis and next week focus
- Cleans up old completed tasks (>7 days)
- Records weekly stats (captures by category, tasks completed) in `data/weekly-stats.json` (gitignored) via `src/digests/weeklyStats.js`; the prior 5 weeks plus the current week are passed to the LLM as a WEEKLY TREND section

**src/digests/maintenance.js** - Maintenance tasks:
- **Daily**: Matches completed Google Tasks to open inbox items and auto-closes them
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

The scheduler (node-cron) manages these tasks in America/Phoenix timezone:

- **4:30 AM (every day), 12:05 PM and 4:05 PM (Mon-Fri)**: Daily maintenance (auto-close items whose Google Task was completed)
- **5:00 AM (Mon-Fri)**: Daily digest generation
- **8:00 PM (Sundays)**: Weekly orphan cleanup + weekly digest generation
- **7am-3pm (weekdays, hourly)**: Calendar sync (1 day ahead)
- **4pm, 5pm, 6pm (Mon-Thu)**: Calendar sync (2 days ahead)
- **4pm (Fridays)**: Calendar sync (4 days ahead, covers weekend)

## Notion Database Schema

All databases have "Last Touched" date field and are linked from Inbox Log.

- **Inbox Log**: Original Text, Filed-To, Destination Name, Confidence, Status, Slack Thread TS, Created, Created by
- **People**: Name, Status (Backlog/Active/Needs Review/Done), Context, Follow-ups, Tags
- **Projects**: Name, Status (Backlog/Active/Blocked/Done), Next Action, Notes, Tags
- **Admin**: Name, Status (Backlog/Active/Done), Notes, Due Date, Created, Last Touched

## Status Lifecycle

New captures start as **Backlog** (Inbox Log, People, Projects, Admin). A record becomes **Active** only when the daily digest adds it to Google Tasks (the digest cites the record via `sourceId`). Blocked/Done work as before.

## Important Notes

- Token files (`token.json`, `credentials.json`) are gitignored for security
- Slack bot uses Socket Mode (xapp token) for reliable connection
- LLM client falls back to Anthropic SDK if primary provider fails
- All scheduled tasks use America/Phoenix timezone
- Confidence threshold for categorization is 0.6 (60%)
- Spelling never learns from captures (a word misspelled the same way twice is still wrong); work vocabulary is the hand-curated `PROTECTED_WORDS` in `src/text/cleanup.js`. Capitalised words are only corrected to a protected term, so names are never "fixed"
- The spelling index is built at startup (~125 MB RAM for 80k words); `spelling.maxWords` in credentials.json (e.g. 40000) trades accuracy for memory on a small Pi
- Text fixes are best-effort: if correction or date parsing throws, the capture is saved as typed
- Events synced with COLOR_ID = 8 for visual identification
- Weekly orphan cleanup ensures referential integrity: records are archived if not linked from Inbox Log