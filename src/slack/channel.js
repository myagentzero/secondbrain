const { getSlackConfig } = require('../config');

// The bot only handles messages in the one channel named by slack.secondbrainChannel. Without
// this, a bot invited to a second channel (or two bots sharing a channel) would capture and reply
// to everything there. Slack events carry a channel ID, the config holds a name, so the name is
// resolved to an ID once (needs channels:read, plus groups:read for a private channel) and cached.

const configuredChannel = () =>
  String(getSlackConfig().secondbrainChannel || 'secondbrain').trim().replace(/^#/, '').toLowerCase();

// An ID can be configured directly instead of a name
const looksLikeId = (value) => /^[CG][A-Z0-9]{8,}$/i.test(value);

const findChannelId = async (client, wanted) => {
  if (looksLikeId(wanted)) return wanted.toUpperCase();

  const search = async (types) => {
    let cursor;
    do {
      const res = await client.conversations.list({ types, exclude_archived: true, limit: 200, cursor });
      const hit = (res.channels || []).find(c => String(c.name).toLowerCase() === wanted);
      if (hit) return hit.id;
      cursor = res.response_metadata?.next_cursor || undefined;
    } while (cursor);
    return null;
  };

  try {
    return await search('public_channel,private_channel');
  } catch (error) {
    // No groups:read scope: public channels only
    if (error.data?.error === 'missing_scope') return search('public_channel');
    throw error;
  }
};

const createChannelFilter = (client, wanted = configuredChannel()) => {
  let pending = null;

  const resolve = () => {
    if (!pending) {
      pending = findChannelId(client, wanted)
        .then(id => {
          if (!id) throw new Error(`Slack channel "${wanted}" not found`);
          console.log(`Listening only in #${wanted} (${id})`);
          return id;
        })
        // Not cached on failure, so a later message retries
        .catch(error => { pending = null; throw error; });
    }
    return pending;
  };

  // Fails closed: if the channel can't be resolved, nothing is handled
  const allows = async (channel) => {
    try {
      return channel === await resolve();
    } catch (error) {
      console.error(`Ignoring message: could not resolve channel "${wanted}":`, error.message);
      return false;
    }
  };

  return { resolve, allows };
};

module.exports = { createChannelFilter, findChannelId, configuredChannel };
