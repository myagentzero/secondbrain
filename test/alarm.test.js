const test = require('node:test');
const assert = require('node:assert');
const { parseAlarmCommand, nextAlarmInstant, formatClock } = require('../src/echo/alarm');

test('alarm times parse to hour and minute', () => {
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

test('the next alarm is today if still ahead on the device clock, otherwise tomorrow', () => {
  const at = (day, hour, minute) => new Date(2026, 10, day, hour, minute);
  assert.strictEqual(nextAlarmInstant(6, 30, at(30, 5, 0)).getTime(), at(30, 6, 30).getTime());
  assert.strictEqual(nextAlarmInstant(6, 30, at(30, 7, 0)).getTime(), at(31, 6, 30).getTime());
  assert.strictEqual(nextAlarmInstant(6, 30, at(30, 6, 30)).getTime(), at(31, 6, 30).getTime());
});

test('alarm times are shown in 12-hour form', () => {
  assert.strictEqual(formatClock(0, 5), '12:05 AM');
  assert.strictEqual(formatClock(6, 30), '6:30 AM');
  assert.strictEqual(formatClock(12, 0), '12:00 PM');
  assert.strictEqual(formatClock(18, 30), '6:30 PM');
});
