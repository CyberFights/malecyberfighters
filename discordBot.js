const { Client, GatewayIntentBits, Partials } = require('discord.js');
const EventEmitter = require('events');
const {
  parseArenaChannelIds,
  isBridgeableArenaMessage,
  buildIngressEndpoint,
  relayArenaMessage
} = require('./discordArenaBridge');

const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || null;

// The community channel(s) whose messages mirror into the website Arena.
// Comma-separated; empty means "do not relay" (the bot then only bridges
// DMs, exactly as before).
const ARENA_CHANNEL_IDS = parseArenaChannelIds(process.env.DISCORD_ARENA_CHANNEL_ID);
const CHAT_INGRESS_KEY = (process.env.CHAT_INGRESS_KEY || '').trim();
const CHAT_INGRESS_URL = process.env.CHAT_INGRESS_URL || null;
// Internal loopback by default: the bot runs inside the web process, so the
// relay reaches the ingress without leaving the box. CHAT_INGRESS_URL
// overrides it for a remote/standalone deployment of this bot.
const ARENA_INGRESS_ENDPOINT = buildIngressEndpoint({
  baseUrl: CHAT_INGRESS_URL,
  port: process.env.PORT || 3000
});

const discordEvents = new EventEmitter();
let discordClient = null;

if (DISCORD_BOT_TOKEN) {
  discordClient = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      // Without GuildMessages the gateway never delivers channel messages,
      // so the Arena relay below could never fire.
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.DirectMessages,
      GatewayIntentBits.MessageContent
    ],
    partials: [Partials.Channel]
  });

  discordClient.on('ready', () => {
    console.log(`[Discord] Bot logged in as ${discordClient.user.tag}`);
    if (ARENA_CHANNEL_IDS.length) {
      console.log(`[Discord] Arena relay enabled for channel(s): ${ARENA_CHANNEL_IDS.join(', ')}`);
    } else {
      console.log('[Discord] Arena relay disabled (DISCORD_ARENA_CHANNEL_ID is empty)');
    }
    if (ARENA_CHANNEL_IDS.length && !CHAT_INGRESS_KEY) {
      console.warn(
        '[Discord] CHAT_INGRESS_KEY is empty — the Arena endpoint will refuse ' +
        'relayed messages (it only accepts a member session). Set CHAT_INGRESS_KEY.'
      );
    }
  });

  if (ARENA_CHANNEL_IDS.length && !CHAT_INGRESS_KEY) {
    console.warn(
      '[Discord] DISCORD_ARENA_CHANNEL_ID is set but CHAT_INGRESS_KEY is empty — ' +
      'relayed messages will be rejected with HTTP 401.'
    );
  }

  discordClient.on('messageCreate', message => {
    // Channel message in a configured Arena channel → relay into the website.
    // Webhook posts (including this site's own relay) and bot messages are
    // excluded inside isBridgeableArenaMessage, so nothing echoes back.
    if (isBridgeableArenaMessage(message, ARENA_CHANNEL_IDS)) {
      relayArenaMessage(message, {
        endpoint: ARENA_INGRESS_ENDPOINT,
        key: CHAT_INGRESS_KEY
      }).catch(() => { /* relayArenaMessage never throws; belt and braces */ });
      return;
    }

    // Ignore bot messages and non-DM messages
    if (message.author.bot || message.guildId) return;

    // Resolve image attachments to their (expiring) CDN URLs so the website
    // can re-host them on ImgBB rather than storing a link that 404s later.
    // The attachments field is a discord.js Collection, not an Array —
    // turn it into one, or the .map result is not something
    // setupDiscordListener can use and every image silently disappears.
    const imageUrls = [...((message.attachments && typeof message.attachments.values === 'function')
      ? message.attachments.values()
      : message.attachments || [])]
      .filter(a => a && String(a.contentType || '').startsWith('image/'))
      .map(a => a.url)
      .filter(Boolean);

    discordEvents.emit('dm', {
      discordId: message.author.id,
      text: message.content,
      imageUrls
    });
  });

  discordClient.login(DISCORD_BOT_TOKEN).catch(err => {
    console.error(`[Discord] Bot login failed:`, err);
  });
}

async function sendDiscordDM(discordId, message) {
  if (!discordClient || !discordClient.isReady()) return;
  try {
    const user = await discordClient.users.fetch(discordId);
    if (user) {
      await user.send(message);
    }
  } catch (err) {
    console.error(`[Discord] Error sending DM to ${discordId}:`, err);
  }
}

module.exports = { discordClient, sendDiscordDM, discordEvents };
