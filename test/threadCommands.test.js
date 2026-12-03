const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const stub = (relPath, exports) => {
  const file = require.resolve(path.join('..', relPath));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};

// Capture the message handler that setupHandlers registers, with Slack and Notion stubbed out
let messageHandler;
const corrections = [];
stub('src/slack/client', {
  getApp: () => ({ client: {}, message: (fn) => { messageHandler = fn; } })
});
stub('src/slack/channel', {
  createChannelFilter: () => ({ resolve: async () => 'C1', allows: async () => true })
});
stub('src/notion/databases', new Proxy({}, {
  get: (_, name) => name === 'findInboxLogByThreadTs'
    ? async (ts) => { corrections.push(ts); return null; }
    : async () => null
}));
stub('src/capture/categorize', {
  categorizeMessage: async () => { throw new Error('captured'); },
  reclassifyMessage: async () => null
});

require('../src/slack/handlers').setupHandlers();

const send = async (message) => {
  const replies = [];
  await messageHandler({ message: { channel: 'C1', ...message }, say: async (r) => { replies.push(r); } });
  return replies;
};

test('commands sent inside a thread are answered in that thread', async () => {
  const [help] = await send({ text: 'help', ts: '200.1', thread_ts: '100.1' });
  assert.match(help.text, /Echo alarm clock/);
  assert.strictEqual(help.thread_ts, '100.1');

  const [alarms] = await send({ text: 'alarms', ts: '200.2', thread_ts: '100.1' });
  assert.match(alarms.text, /:alarm_clock:/);
  assert.strictEqual(alarms.thread_ts, '100.1');

  const [stop] = await send({ text: 'alarm stop', ts: '200.3', thread_ts: '100.1' });
  assert.match(stop.text, /:alarm_clock:/);
  assert.strictEqual(stop.thread_ts, '100.1');
});

test('top-level commands still reply in a thread on the message', async () => {
  const [stop] = await send({ text: 'alarm stop', ts: '300.1' });
  assert.match(stop.text, /:alarm_clock:/);
  assert.strictEqual(stop.thread_ts, '300.1');
});

test('one-word thread replies that are not commands are still corrections', async () => {
  corrections.length = 0;
  await send({ text: 'Done', ts: '400.2', thread_ts: '400.1' });
  assert.deepStrictEqual(corrections, ['400.1']);
});

test('other multi-word thread replies are ignored', async () => {
  corrections.length = 0;
  const replies = await send({ text: 'thanks for filing that', ts: '500.2', thread_ts: '500.1' });
  assert.deepStrictEqual(replies, []);
  assert.deepStrictEqual(corrections, []);
});
