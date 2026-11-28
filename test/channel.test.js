const test = require('node:test');
const assert = require('node:assert');
const { createChannelFilter, findChannelId } = require('../src/slack/channel');
const { isHelpCommand, HELP_TEXT } = require('../src/slack/help');

// A fake Slack client whose conversations.list returns the given pages
const fakeClient = (pages, { failFirst = false } = {}) => {
  let calls = 0;
  return {
    calls: () => calls,
    conversations: {
      list: async ({ cursor }) => {
        calls++;
        if (failFirst && calls === 1) throw new Error('boom');
        const i = cursor ? Number(cursor) : 0;
        return {
          channels: pages[i],
          response_metadata: { next_cursor: i + 1 < pages.length ? String(i + 1) : '' }
        };
      }
    }
  };
};

test('only the configured channel is allowed, matched by resolved ID', async () => {
  const filter = createChannelFilter(fakeClient([[{ id: 'C1', name: 'general' }, { id: 'C2', name: 'secondbrain' }]]), 'secondbrain');
  assert.strictEqual(await filter.allows('C2'), true);
  assert.strictEqual(await filter.allows('C1'), false);
  assert.strictEqual(await filter.allows('D9'), false);
});

test('channel lookup pages through the list and is cached', async () => {
  const client = fakeClient([[{ id: 'C1', name: 'a' }], [{ id: 'C2', name: 'echo' }]]);
  const filter = createChannelFilter(client, 'echo');
  assert.strictEqual(await filter.allows('C2'), true);
  const after = client.calls();
  assert.strictEqual(await filter.allows('C2'), true);
  assert.strictEqual(client.calls(), after);
});

test('an unknown channel fails closed and is retried on the next message', async () => {
  const client = fakeClient([[{ id: 'C1', name: 'general' }]]);
  const filter = createChannelFilter(client, 'secondbrain');
  assert.strictEqual(await filter.allows('C1'), false);
  const first = client.calls();
  assert.strictEqual(await filter.allows('C1'), false);
  assert.ok(client.calls() > first);
});

test('a failed lookup does not let messages through, and recovers', async () => {
  const filter = createChannelFilter(fakeClient([[{ id: 'C2', name: 'secondbrain' }]], { failFirst: true }), 'secondbrain');
  assert.strictEqual(await filter.allows('C2'), false);
  assert.strictEqual(await filter.allows('C2'), true);
});

test('a channel ID in the config is used as is', async () => {
  assert.strictEqual(await findChannelId({}, 'c0abc12345'), 'C0ABC12345');
});

test('private channels need groups:read; without it public channels are still searched', async () => {
  const client = {
    conversations: {
      list: async ({ types }) => {
        if (types.includes('private_channel')) { const e = new Error('x'); e.data = { error: 'missing_scope' }; throw e; }
        return { channels: [{ id: 'C7', name: 'secondbrain' }], response_metadata: {} };
      }
    }
  };
  assert.strictEqual(await findChannelId(client, 'secondbrain'), 'C7');
});

test('help is recognised on its own', () => {
  assert.ok(isHelpCommand('help'));
  assert.ok(isHelpCommand('  Help! '));
  assert.ok(!isHelpCommand('help me move the couch'));
  assert.ok(HELP_TEXT.includes('Thread replies'));
});
