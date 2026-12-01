const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { getApp } = require('../slack/client');
const { phoenixDate } = require('../time');

// Slack and physical button control for the Echo's alarm clock.
// Slack commands: "alarm 6:30", "alarm 6:30pm", "alarms", "alarm cancel", "alarm stop", "alarm snooze".
// Physical button on Echo (/dev/input/event1):
//   - Short press (< 1s): turn off alarm
//   - Long press (>= 1s): snooze alarm for 9 minutes
// Alarms are saved to data/alarms.json so they survive a restart; the tone is played by
// scripts/echo-alarm/echo-alarm, installed on the Echo as /usr/local/bin/echo-alarm.

const STORE_PATH = path.join(__dirname, '..', '..', 'data', 'alarms.json');
const PLAY_SECONDS = 180;
const TIMEOUT_MS = (PLAY_SECONDS + 10) * 1000;
const MISSED_GRACE_MS = 10 * 60 * 1000;
const SNOOZE_MS = 9 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// America/Phoenix is UTC-7 all year (no DST), so a Phoenix wall-clock time is a fixed offset from UTC
const PHOENIX_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;

// "alarm 6:30" -> { hour: 6, minute: 30 }. No am/pm means 24-hour time, so "alarm 18:30" works too.
const parseClock = (text) => {
  const match = String(text || '').trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  if (minute > 59) return null;
  if (match[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (match[3].toLowerCase() === 'pm' ? 12 : 0);
  } else if (hour > 23) {
    return null;
  }
  return { hour, minute };
};

// Returns { action, ... } for an alarm command, or null when the text isn't one (so it is captured)
const parseAlarmCommand = (text) => {
  const trimmed = String(text || '').trim().toLowerCase();
  if (trimmed === 'alarms' || trimmed === 'alarm list') return { action: 'list' };
  if (trimmed === 'alarm cancel') return { action: 'cancel' };
  if (trimmed === 'alarm stop') return { action: 'stop' };
  if (trimmed === 'alarm snooze' || trimmed === 'snooze') return { action: 'snooze' };
  const match = trimmed.match(/^alarm\s+(.+)$/);
  if (!match) return null;
  const clock = parseClock(match[1]);
  return clock ? { action: 'set', ...clock } : null;
};

const pad = (n) => String(n).padStart(2, '0');

const formatClock = (hour, minute) =>
  `${hour % 12 || 12}:${pad(minute)} ${hour < 12 ? 'AM' : 'PM'}`;

const formatWait = (ms) => {
  const minutes = Math.max(1, Math.round(ms / 60000));
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h ${pad(minutes % 60)}m` : `${minutes}m`;
};

// The Phoenix wall-clock time on the given Phoenix date (YYYY-MM-DD), as an instant
const phoenixInstant = (dateStr, hour, minute) => {
  const [y, mo, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d, hour, minute) + PHOENIX_UTC_OFFSET_MS);
};

// The next time the clock reads hour:minute in Phoenix: today if still ahead, otherwise tomorrow
const nextAlarmInstant = (hour, minute, now = new Date()) => {
  const today = phoenixInstant(phoenixDate(now), hour, minute);
  return today > now ? today : new Date(today.getTime() + DAY_MS);
};

const timers = new Map();
const playing = new Set();
let currentRingingAlarm = null;
let alarms = [];

const loadStore = () => {
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    return Array.isArray(parsed.alarms) ? parsed.alarms : [];
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Failed to read alarms:', error.message);
    return [];
  }
};

const saveStore = () => {
  fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
  const tmp = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ alarms }, null, 2));
  fs.renameSync(tmp, STORE_PATH);
};

const notifySlack = async (channel, threadTs, text) => {
  try {
    const payload = { channel, text };
    if (threadTs) payload.thread_ts = String(threadTs);
    await getApp().client.chat.postMessage(payload);
  } catch (error) {
    console.error('Could not post Slack message:', error.message);
  }
};

const playTone = (alarm) => {
  const child = execFile('echo-alarm', ['play', '--seconds', String(PLAY_SECONDS)], { timeout: TIMEOUT_MS }, (error) => {
    playing.delete(child);
    if (currentRingingAlarm === alarm) {
      currentRingingAlarm = null;
    }
    const code = error ? error.code : 0;
    if (code === 10) {
      // Exit code 10: Action button pressed (short press) -> Turn off
      console.log('Alarm turned off via Echo Action button');
      notifySlack(alarm.channel, alarm.threadTs, ':white_check_mark: Alarm turned off with Echo Action button.');
    } else if (code === 11) {
      // Exit code 11: Action button held (long press) -> Snooze
      console.log('Alarm snoozed via Echo Action button');
      snoozeAlarm(alarm);
      notifySlack(alarm.channel, alarm.threadTs, ':zzz: Alarm snoozed for 9 minutes with Echo Action button.');
    } else if (error && error.signal !== 'SIGTERM') {
      console.error('Alarm tone exited:', error.message);
    }
  });
  playing.add(child);
};

const snoozeAlarm = (alarm) => {
  const snoozeAt = new Date(Date.now() + SNOOZE_MS);
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Phoenix', hourCycle: 'h23', hour: 'numeric', minute: 'numeric'
  }).formatToParts(snoozeAt);
  const hour = Number(p.find(x => x.type === 'hour').value);
  const minute = Number(p.find(x => x.type === 'minute').value);

  const snoozed = {
    id: crypto.randomUUID().slice(0, 8),
    at: snoozeAt.toISOString(),
    hour,
    minute,
    channel: alarm.channel,
    threadTs: alarm.threadTs
  };
  alarms.push(snoozed);
  alarms.sort((a, b) => new Date(a.at) - new Date(b.at));
  saveStore();
  schedule(snoozed);
  return snoozed;
};

const fire = async (alarm) => {
  timers.delete(alarm.id);
  alarms = alarms.filter(a => a.id !== alarm.id);
  saveStore();
  currentRingingAlarm = alarm;
  console.log(`Alarm for ${formatClock(alarm.hour, alarm.minute)} is ringing`);
  playTone(alarm);
  await notifySlack(
    alarm.channel,
    alarm.threadTs,
    `:alarm_clock: Wake up! Alarm for ${formatClock(alarm.hour, alarm.minute)}.\n• Press the Action button or post \`alarm stop\` to turn it off.\n• Hold the Action button or post \`alarm snooze\` to sleep for 9 min.`
  );
};

const schedule = (alarm) => {
  timers.set(alarm.id, setTimeout(() => fire(alarm), Math.max(0, new Date(alarm.at) - Date.now())));
};

// Called at startup: re-arm saved alarms. One that passed while the bot was down still rings if it's
// recent, since waking up late is the point; an old one is dropped.
const restoreAlarms = () => {
  alarms = loadStore();
  const now = Date.now();
  for (const alarm of alarms.slice()) {
    if (new Date(alarm.at) < now - MISSED_GRACE_MS) {
      console.log(`Dropping alarm for ${formatClock(alarm.hour, alarm.minute)}: it was missed while the bot was down`);
      alarms = alarms.filter(a => a.id !== alarm.id);
    } else if (new Date(alarm.at) <= now) {
      fire(alarm);
    } else {
      schedule(alarm);
    }
  }
  saveStore();
  console.log(`Alarms restored: ${alarms.length} pending`);
};

const setAlarm = ({ hour, minute, channel, threadTs }) => {
  const at = nextAlarmInstant(hour, minute);
  const alarm = { id: crypto.randomUUID().slice(0, 8), at: at.toISOString(), hour, minute, channel, threadTs };
  alarms.push(alarm);
  alarms.sort((a, b) => new Date(a.at) - new Date(b.at));
  saveStore();
  schedule(alarm);
  return alarm;
};

const cancelAll = () => {
  const count = alarms.length;
  for (const alarm of alarms) {
    clearTimeout(timers.get(alarm.id));
    timers.delete(alarm.id);
  }
  alarms = [];
  saveStore();
  return count;
};

const stopTone = () => {
  const stopped = playing.size;
  for (const child of playing) child.kill('SIGTERM');
  playing.clear();
  currentRingingAlarm = null;
  return stopped;
};

// Reply text for an alarm command. `channel` and `threadTs` are where a set alarm will post when it rings.
const handleAlarmCommand = (command, { channel, threadTs }) => {
  const now = Date.now();
  if (command.action === 'set') {
    const alarm = setAlarm({ hour: command.hour, minute: command.minute, channel, threadTs });
    return `Alarm set for ${formatClock(alarm.hour, alarm.minute)} (in ${formatWait(new Date(alarm.at) - now)}).`;
  }
  if (command.action === 'list') {
    if (!alarms.length) return 'No alarms set.';
    return alarms
      .map(a => `• ${formatClock(a.hour, a.minute)} (in ${formatWait(new Date(a.at) - now)})`)
      .join('\n');
  }
  if (command.action === 'cancel') {
    const count = cancelAll();
    return count ? `Cancelled ${count} alarm${count === 1 ? '' : 's'}.` : 'No alarms to cancel.';
  }
  if (command.action === 'snooze') {
    if (!playing.size && !currentRingingAlarm) {
      return 'No alarm is currently ringing to snooze.';
    }
    const ringing = currentRingingAlarm;
    stopTone();
    if (ringing) {
      snoozeAlarm(ringing);
      return 'Alarm snoozed for 9 minutes.';
    }
    return 'Alarm silenced.';
  }
  const stopped = stopTone();
  return stopped ? 'Alarm stopped.' : 'No alarm is ringing.';
};

module.exports = {
  parseAlarmCommand,
  nextAlarmInstant,
  formatClock,
  handleAlarmCommand,
  restoreAlarms
};
