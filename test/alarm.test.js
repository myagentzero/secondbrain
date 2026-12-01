const test = require('node:test');
const assert = require('node:assert');
const { parseAlarmCommand, nextAlarmInstant, formatClock } = require('../src/echo/alarm');

test('alarm times parse to Phoenix hour and minute', () => {
  assert.deepStrictEqual(parseAlarmCommand('alarm 6:30'), { action: 'set', hour: 6, minute: 30 });
  assert.deepStrictEqual(parseAlarmCommand('  Alarm 6:30 PM '), { action: 'set', hour: 18, minute: 30 });
  assert.deepStrictEqual(parseAlarmCommand('alarm 7am'), { action: 'set', hour: 7, minute: 0 });
  assert.deepStrictEqual(parseAlarmCommand('alarm 12am'), { action: 'set', hour: 0, minute: 0 });
  assert.deepStrictEqual(parseAlarmCommand('alarm 18:30'), { action: 'set', hour: 18, minute: 30 });
});

test('alarm subcommands are recognised', () => {
  assert.deepStrictEqual(parseAlarmCommand('alarms'), { action: 'list' });
  assert.deepStrictEqual(parseAlarmCommand('alarm cancel'), { action: 'cancel' });
  assert.deepStrictEqual(parseAlarmCommand('alarm stop'), { action: 'stop' });
  assert.deepStrictEqual(parseAlarmCommand('alarm snooze'), { action: 'snooze' });
  assert.deepStrictEqual(parseAlarmCommand('snooze'), { action: 'snooze' });
});

test('anything else is left for capture', () => {
  assert.strictEqual(parseAlarmCommand('alarm'), null);
  assert.strictEqual(parseAlarmCommand('alarm me tomorrow'), null);
  assert.strictEqual(parseAlarmCommand('set alarm 6'), null);
  assert.strictEqual(parseAlarmCommand('alarm 25:00'), null);
  assert.strictEqual(parseAlarmCommand('alarm 6:75'), null);
  assert.strictEqual(parseAlarmCommand('alarm 13pm'), null);
  assert.strictEqual(parseAlarmCommand('alarm 0am'), null);
  assert.strictEqual(parseAlarmCommand('alarm 6:30; reboot'), null);
  assert.strictEqual(parseAlarmCommand('call the alarm 6'), null);
});

test('the next alarm is today if still ahead in Phoenix, otherwise tomorrow', () => {
  // 12:00 UTC is 05:00 in Phoenix (UTC-7, no DST)
  assert.strictEqual(nextAlarmInstant(6, 30, new Date('2026-11-30T12:00:00Z')).toISOString(), '2026-11-30T13:30:00.000Z');
  // 14:00 UTC is 07:00 in Phoenix, so 6:30 has passed and the alarm is tomorrow
  assert.strictEqual(nextAlarmInstant(6, 30, new Date('2026-11-30T14:00:00Z')).toISOString(), '2026-12-01T13:30:00.000Z');
});

test('alarm times are shown in 12-hour form', () => {
  assert.strictEqual(formatClock(0, 5), '12:05 AM');
  assert.strictEqual(formatClock(6, 30), '6:30 AM');
  assert.strictEqual(formatClock(12, 0), '12:00 PM');
  assert.strictEqual(formatClock(18, 30), '6:30 PM');
});
