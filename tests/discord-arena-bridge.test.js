/**
 * Tests for discordArenaBridge.js — the inbound half of the Discord bridge:
 * channel messages typed in Discord are POSTed to /api/chatMessage and end up
 * in the Arena.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseArenaChannelIds,
  formatDiscordContent,
  imageAttachments,
  displayNameOf,
  isBridgeableArenaMessage,
  buildArenaPayload,
  buildIngressEndpoint,
  relayArenaMessage
} = require('../discordArenaBridge');

const CHANNEL = '111222333';

function fakeMessage(overrides = {}) {
  return {
    id: '9001',
    guildId: 'guild-1',
    channelId: CHANNEL,
    webhookId: null,
    content: 'hello arena',
    createdTimestamp: 1_700_000_000_000,
    author: {
      id: '7001',
      username: 'rex_99',
      globalName: 'Rex The Wrestler',
      bot: false,
      displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/7001/abc.png'
    },
    member: { displayName: 'Rexx' },
    mentions: { users: new Map(), roles: new Map(), channels: new Map() },
    attachments: new Map(),
    ...overrides
  };
}

/* ------------------------ channel configuration ---------------------- */

test('parseArenaChannelIds splits, trims and drops empties', () => {
  assert.deepEqual(parseArenaChannelIds(' 123 , 456 ,, 789 '), ['123', '456', '789']);
  assert.deepEqual(parseArenaChannelIds(''), []);
  assert.deepEqual(parseArenaChannelIds(undefined), []);
  assert.deepEqual(parseArenaChannelIds(',,,'), []);
});

/* ------------------- which messages get bridged ---------------------- */

test('a human message in the configured channel is bridgeable', () => {
  assert.equal(isBridgeableArenaMessage(fakeMessage(), [CHANNEL]), true);
});

test('bot messages are never bridged (prevents the webhook echo loop)', () => {
  const msg = fakeMessage({ author: { ...fakeMessage().author, bot: true } });
  assert.equal(isBridgeableArenaMessage(msg, [CHANNEL]), false);
});

test('webhook posts are never bridged even if the author is not flagged', () => {
  assert.equal(isBridgeableArenaMessage(fakeMessage({ webhookId: 'wh-1' }), [CHANNEL]), false);
});

test('direct messages are left to the DM bridge', () => {
  assert.equal(isBridgeableArenaMessage(fakeMessage({ guildId: null }), [CHANNEL]), false);
});

test('no channel configured means nothing is relayed', () => {
  assert.equal(isBridgeableArenaMessage(fakeMessage(), []), false);
  assert.equal(isBridgeableArenaMessage(fakeMessage(), undefined), false);
});

test('messages from other channels are not relayed', () => {
  assert.equal(isBridgeableArenaMessage(fakeMessage(), ['999']), false);
});

/* ---------------------- mention/emoji formatting --------------------- */

test('user mentions resolve to display names', () => {
  const msg = fakeMessage({
    content: 'yo <@7002> and <@!7003>',
    mentions: {
      users: new Map([
        ['7002', { id: '7002', username: 'jane', globalName: 'Jane' }],
        ['7003', { id: '7003', username: 'sam' }]
      ])
    }
  });
  assert.equal(formatDiscordContent(msg), 'yo @Jane and @sam');
});

test('unknown mentions are left untouched rather than mangled', () => {
  const msg = fakeMessage({ content: 'ping <@7777>', mentions: { users: new Map() } });
  assert.equal(formatDiscordContent(msg), 'ping <@7777>');
});

test('role and channel mentions resolve to names', () => {
  const msg = fakeMessage({
    content: '<@&50> meet in <#60>',
    mentions: {
      users: new Map(),
      roles: new Map([['50', { id: '50', name: 'Wrestlers' }]]),
      channels: new Map([['60', { id: '60', name: 'general' }]])
    }
  });
  assert.equal(formatDiscordContent(msg), '@Wrestlers meet in #general');
});

test('custom emoji collapse to :name:', () => {
  assert.equal(formatDiscordContent(fakeMessage({ content: 'nice <:pepega:123> and <a:wave:456>' })), 'nice :pepega: and :wave:');
});

/* -------------------------- payload building ------------------------- */

test('display name prefers guild nickname, then global name, then username', () => {
  assert.equal(displayNameOf(fakeMessage()), 'Rexx');
  assert.equal(displayNameOf(fakeMessage({ member: null })), 'Rex The Wrestler');
  assert.equal(displayNameOf(fakeMessage({ member: null, author: { username: 'rex_99', bot: false } })), 'rex_99');
});

test('attachments are filtered to images and mapped to snake_case', () => {
  const msg = fakeMessage({
    attachments: new Map([
      ['a1', { url: 'https://cdn.discordapp.com/a.png', contentType: 'image/png', name: 'a.png' }],
      ['a2', { url: 'https://cdn.discordapp.com/b.zip', contentType: 'application/zip', name: 'b.zip' }],
      ['a3', { url: 'https://cdn.discordapp.com/c.jpg', contentType: 'image/jpeg' }]
    ])
  });
  assert.deepEqual(imageAttachments(msg), [
    { url: 'https://cdn.discordapp.com/a.png', content_type: 'image/png', filename: 'a.png' },
    { url: 'https://cdn.discordapp.com/c.jpg', content_type: 'image/jpeg', filename: null }
  ]);
});

test('payload carries username, ISO timestamp, avatar and imageUrl', () => {
  const msg = fakeMessage({
    attachments: new Map([
      ['a1', { url: 'https://cdn.discordapp.com/a.png', contentType: 'image/png' }]
    ])
  });
  const payload = buildArenaPayload(msg);
  assert.equal(payload.username, 'Rexx');
  assert.equal(payload.message, 'hello arena');
  assert.equal(payload.timestamp, new Date(1_700_000_000_000).toISOString());
  assert.equal(payload.avatar, 'https://cdn.discordapp.com/avatars/7001/abc.png');
  assert.equal(payload.imageUrl, 'https://cdn.discordapp.com/a.png');
  assert.equal(payload.attachments.length, 1);
});

test('text-free payloads are still valid when there is an image', () => {
  const msg = fakeMessage({
    content: '',
    attachments: new Map([
      ['a1', { url: 'https://cdn.discordapp.com/a.png', contentType: 'image/png' }]
    ])
  });
  const payload = buildArenaPayload(msg);
  assert.equal(payload.message, '');
  assert.equal(payload.imageUrl, 'https://cdn.discordapp.com/a.png');
});

/* --------------------------- the relay call -------------------------- */

test('relay posts the payload to the ingress with the shared key', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push([url, options]);
    return { ok: true, status: 200 };
  };

  const result = await relayArenaMessage(fakeMessage(), {
    fetchImpl,
    endpoint: 'http://127.0.0.1:3000/api/chatMessage',
    key: 'test-key',
    log: { warn() {} }
  });

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  const [url, options] = calls[0];
  assert.equal(url, 'http://127.0.0.1:3000/api/chatMessage');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers['x-chat-ingress-key'], 'test-key');
  const body = JSON.parse(options.body);
  assert.equal(body.username, 'Rexx');
  assert.equal(body.message, 'hello arena');
});

test('a rejected relay reports the status instead of throwing', async () => {
  const fetchImpl = async () => ({ ok: false, status: 401 });
  const result = await relayArenaMessage(fakeMessage(), {
    fetchImpl,
    endpoint: 'http://127.0.0.1:3000/api/chatMessage',
    key: 'wrong-key',
    log: { warn() {} }
  });
  assert.deepEqual(result, { ok: false, reason: 'http_401' });
});

test('a network failure is swallowed into a result object', async () => {
  const fetchImpl = async () => { throw new Error('connection refused'); };
  const result = await relayArenaMessage(fakeMessage(), {
    fetchImpl,
    endpoint: 'http://127.0.0.1:3000/api/chatMessage',
    key: 'test-key',
    log: { warn() {} }
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'connection refused');
});

test('a message with no text and no image is not sent at all', async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return { ok: true, status: 200 }; };
  const result = await relayArenaMessage(fakeMessage({ content: '' }), {
    fetchImpl,
    endpoint: 'http://127.0.0.1:3000/api/chatMessage',
    key: 'test-key',
    log: { warn() {} }
  });
  assert.deepEqual(result, { ok: false, reason: 'empty_message' });
  assert.equal(called, false);
});

test('relay refuses to run without a key or endpoint', async () => {
  const fetchImpl = async () => ({ ok: true, status: 200 });
  assert.deepEqual(
    await relayArenaMessage(fakeMessage(), { fetchImpl, endpoint: '', key: 'k', log: { warn() {} } }),
    { ok: false, reason: 'no_endpoint' }
  );
  assert.deepEqual(
    await relayArenaMessage(fakeMessage(), { fetchImpl, endpoint: 'http://x/', key: '', log: { warn() {} } }),
    { ok: false, reason: 'no_key' }
  );
});

/* -------------------------- endpoint default ------------------------- */

test('endpoint defaults to loopback on the configured port', () => {
  assert.equal(buildIngressEndpoint({ port: 3100 }), 'http://127.0.0.1:3100/api/chatMessage');
  assert.equal(buildIngressEndpoint({}), 'http://127.0.0.1:3000/api/chatMessage');
  assert.equal(
    buildIngressEndpoint({ baseUrl: 'https://chat.example.com/' }),
    'https://chat.example.com/api/chatMessage'
  );
});

/* ------------------- the wiring in discordBot.js --------------------- */

test('discordBot.js requests the GuildMessages intent and relays arena messages', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '..', 'discordBot.js'), 'utf8');
  assert.match(source, /GatewayIntentBits\.GuildMessages/);
  assert.match(source, /isBridgeableArenaMessage/);
  assert.match(source, /relayArenaMessage/);
});

test('index.js wires the ingress key into the chat endpoint', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  assert.match(source, /x-chat-ingress-key/);
  assert.match(source, /\/api\/chatMessage/);
});
