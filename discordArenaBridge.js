/**
 * Bridges inbound Discord channel messages into the website Arena.
 *
 * The other direction (website → Discord) is a plain webhook and lives in
 * index.js / discordWebhook.js. This module covers the return path the
 * Discord bot is responsible for: when a member types in the community
 * channel, the bot POSTs that message to this server's own
 * POST /api/chatMessage ingress — the same endpoint any external bridge uses —
 * authenticated with the shared CHAT_INGRESS_KEY (sent as the
 * x-chat-ingress-key header). The endpoint stores the message and broadcasts
 * it over the `externalPublicMessage` socket event, which every chat client
 * renders.
 *
 * Two loops are deliberately broken here:
 *   - webhook posts (including the site's own relay back into the channel)
 *     carry `webhookId` and are never bridged, and
 *   - messages written by any bot (including the site's webhook persona,
 *     whose author has `bot: true`) are never bridged.
 * Without both guards, relaying one Arena message to Discord would bounce
 * straight back into the Arena, forever.
 *
 * Everything here is split into small pure helpers so the rules can be
 * exercised without a database or a gateway connection — see
 * tests/discord-arena-bridge.test.js.
 */

// Discord renders "<@123>", "<#123>", "<@&123>" and "<:name:123>" raw; chat
// text should be human-readable instead.
const USER_MENTION = /<@!?(\d+)>/g;
const ROLE_MENTION = /<@&(\d+)>/g;
const CHANNEL_MENTION = /<#(\d+)>/g;
const CUSTOM_EMOJI = /<a?:([A-Za-z0-9_]+):\d+>/g;

/**
 * Parse the DISCORD_ARENA_CHANNEL_ID env value into a list of channel ids.
 * Accepts a comma-separated list so several channels can mirror the Arena.
 */
function parseArenaChannelIds(value) {
  return String(value || '')
    .split(',')
    .map(part => part.trim())
    .filter(Boolean);
}

// discord.js exposes mention lists as Collections (array-like, with .get);
// tests pass plain Maps or arrays. Accept any of the three.
function collectionGet(collection, id) {
  if (!collection) return null;
  if (typeof collection.get === 'function') return collection.get(id) || null;
  if (Array.isArray(collection)) {
    return collection.find(entry => entry && String(entry.id) === String(id)) || null;
  }
  return null;
}

function userDisplayName(user) {
  if (!user) return null;
  return user.displayName || user.globalName || user.username || user.tag || null;
}

/** The name shown in the Arena for a Discord message's author. */
function displayNameOf(message) {
  return (
    (message && message.member && message.member.displayName) ||
    userDisplayName(message && message.author) ||
    'Discord'
  );
}

/**
 * Turn Discord's mention/emoji markup into something readable in the Arena.
 * Mentions of the author themselves and of unknown users fall back to the id,
 * which is still better than a raw "<@123>" blob.
 */
function formatDiscordContent(message) {
  let text = String((message && message.content) || '');
  const mentions = (message && message.mentions) || {};

  text = text.replace(USER_MENTION, (raw, id) => {
    const name = userDisplayName(collectionGet(mentions.users, id));
    return name ? `@${name}` : raw;
  });
  text = text.replace(ROLE_MENTION, (raw, id) => {
    const role = collectionGet(mentions.roles, id);
    return role && role.name ? `@${role.name}` : raw;
  });
  text = text.replace(CHANNEL_MENTION, (raw, id) => {
    const channel = collectionGet(mentions.channels, id);
    return channel && channel.name ? `#${channel.name}` : raw;
  });
  text = text.replace(CUSTOM_EMOJI, (raw, name) => `:${name}:`);

  return text;
}

/**
 * Image attachments only, mapped to the snake_case shape /api/chatMessage
 * understands. The ingress re-hosts them on ImgBB, because Discord CDN links
 * expire ~24h after issue.
 */
function imageAttachments(message) {
  const raw = message && message.attachments;
  if (!raw) return [];
  const list = typeof raw.values === 'function' ? [...raw.values()] : Array.isArray(raw) ? raw : [...raw];
  return list
    .filter(a => a && a.url && String(a.contentType || '').toLowerCase().startsWith('image/'))
    .slice(0, 4)
    .map(a => ({
      url: a.url,
      content_type: String(a.contentType || 'image/png'),
      filename: a.name || a.filename || null
    }));
}

/** True when this Discord message belongs in the website Arena. */
function isBridgeableArenaMessage(message, channelIds) {
  if (!message) return false;
  if (message.author && message.author.bot) return false;   // bots, incl. webhook personas
  if (message.webhookId) return false;                       // any webhook post — never echo ours
  if (!message.guildId) return false;                        // DMs go through the DM bridge
  if (!Array.isArray(channelIds) || !channelIds.length) return false;
  return channelIds.includes(String(message.channelId));
}

/** Build the JSON body the /api/chatMessage ingress expects. */
function buildArenaPayload(message) {
  const attachments = imageAttachments(message);
  const created = Number(message && message.createdTimestamp);
  const author = (message && message.author) || {};
  const avatar = typeof author.displayAvatarURL === 'function'
    ? author.displayAvatarURL({ size: 128 })
    : (author.avatarURL || null);

  const payload = {
    username: String(displayNameOf(message)).slice(0, 80) || 'Discord',
    message: formatDiscordContent(message),
    timestamp: new Date(Number.isFinite(created) && created > 0 ? created : Date.now()).toISOString(),
    avatar: avatar || null,
    attachments
  };
  if (attachments.length) payload.imageUrl = attachments[0].url;
  return payload;
}

/**
 * Where the bot reaches the ingress. Defaults to loopback on this process's
 * own port; CHAT_INGRESS_URL overrides it (e.g. when the bot runs somewhere
 * other than the web server).
 */
function buildIngressEndpoint({ baseUrl, port } = {}) {
  if (baseUrl && String(baseUrl).trim()) {
    return `${String(baseUrl).trim().replace(/\/+$/, '')}/api/chatMessage`;
  }
  return `http://127.0.0.1:${port || 3000}/api/chatMessage`;
}

/**
 * POST one Discord message to the ingress. Never throws — a failing relay
 * must not take the bot (or the gateway connection) down with it.
 */
async function relayArenaMessage(message, { fetchImpl, endpoint, key, log } = {}) {
  const impl = fetchImpl ? fetchImpl : (typeof fetch === 'function' ? fetch : null);
  const logger = log || console;
  if (!impl) return { ok: false, reason: 'no_fetch' };
  if (!endpoint) return { ok: false, reason: 'no_endpoint' };
  if (!key) return { ok: false, reason: 'no_key' };

  const payload = buildArenaPayload(message);
  if (!payload.message && !payload.imageUrl) {
    return { ok: false, reason: 'empty_message' };
  }

  try {
    const res = await impl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-chat-ingress-key': key
      },
      body: JSON.stringify(payload)
    });

    if (!res || !res.ok) {
      const status = res && res.status ? res.status : 0;
      if (logger && typeof logger.warn === 'function') {
        logger.warn(`[Discord Arena] ingress rejected a relayed message (HTTP ${status})`);
      }
      return { ok: false, reason: `http_${status}` };
    }
    return { ok: true };
  } catch (err) {
    if (logger && typeof logger.warn === 'function') {
      logger.warn(`[Discord Arena] relay failed:`, (err && err.message) || err);
    }
    return { ok: false, reason: (err && err.message) || 'error' };
  }
}

module.exports = {
  parseArenaChannelIds,
  formatDiscordContent,
  imageAttachments,
  displayNameOf,
  isBridgeableArenaMessage,
  buildArenaPayload,
  buildIngressEndpoint,
  relayArenaMessage
};
