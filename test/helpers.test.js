const test = require('node:test');
const assert = require('node:assert');
const { isSameEvent } = require('../src/calendar/sync');
const { mergeText, getSlackThreadTs } = require('../src/notion/databases');

test('events match on title and start instant, not title alone', () => {
  const ev = (summary, dateTime) => ({ summary, start: { dateTime } });
  assert.ok(isSameEvent(ev('Standup', '2026-10-05T16:00:00.000Z'), ev('Standup', '2026-10-05T09:00:00-07:00')));
  assert.ok(!isSameEvent(ev('Standup', '2026-10-05T16:00:00.000Z'), ev('Standup', '2026-10-06T16:00:00.000Z')));
  assert.ok(!isSameEvent(ev('Standup', '2026-10-05T16:00:00.000Z'), ev('Retro', '2026-10-05T16:00:00.000Z')));
});

test('mergeText puts new text first and skips repeats', () => {
  assert.strictEqual(mergeText('', 'new'), 'new');
  assert.strictEqual(mergeText('old', ''), 'old');
  assert.strictEqual(mergeText('old', 'new'), 'new\nold');
  assert.strictEqual(mergeText('new\nold', 'new'), 'new\nold');
});

test('rows without a Slack thread (e.g. from parakeet-notes) yield no thread TS', () => {
  assert.strictEqual(getSlackThreadTs({ properties: { 'Slack Thread TS': { rich_text: [] } } }), null);
  assert.strictEqual(getSlackThreadTs({ properties: {} }), null);
  assert.strictEqual(getSlackThreadTs(undefined), null);
  assert.strictEqual(getSlackThreadTs({ properties: { 'Slack Thread TS': { rich_text: [{ plain_text: ' ' }] } } }), null);
  assert.strictEqual(getSlackThreadTs({ properties: { 'Slack Thread TS': { rich_text: [{ plain_text: '1760000000.000100' }] } } }), '1760000000.000100');
});

test('Phoenix dates are YYYY-MM-DD whatever locale data Node has', () => {
  const { phoenixDate, phoenixDateTime } = require('../src/time');
  assert.strictEqual(phoenixDate(new Date('2026-09-04T12:00:00Z')), '2026-09-04');
  assert.strictEqual(phoenixDate(new Date('2026-09-05T03:00:00Z')), '2026-09-04'); // 8pm Phoenix
  assert.strictEqual(phoenixDateTime(new Date('2026-09-04T19:05:09Z')), '2026-09-04T12:05:09');
});
