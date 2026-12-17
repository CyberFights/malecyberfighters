/**
 * Tests for the combined DM list + DM chat split-pane UI across both
 * public/index.html (utils.js + dm-toggle.js + pm.js) and
 * public/mobile.html (mobile.js).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const { Server } = require('socket.io');
const { io: connectClient } = require('socket.io-client');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const MOBILE_HTML = fs.readFileSync(path.join(ROOT, 'public', 'mobile.html'), 'utf8');

const UTILS_SRC = fs.readFileSync(path.join(ROOT, 'public', 'js', 'utils.js'), 'utf8');
const SCROLL_BACK_SRC = fs.readFileSync(path.join(ROOT, 'public', 'js', 'scroll-back.js'), 'utf8');
const CHAT_SRC = fs.readFileSync(path.join(ROOT, 'public', 'js', 'chat.js'), 'utf8');
const PM_SRC = fs.readFileSync(path.join(ROOT, 'public', 'js', 'pm.js'), 'utf8');
const DM_TOGGLE_SRC = fs.readFileSync(path.join(ROOT, 'public', 'js', 'dm-toggle.js'), 'utf8');
const DESKTOP_CSS = fs.readFileSync(path.join(ROOT, 'public', 'css', 'desktop.css'), 'utf8');

const MOBILE_SRC = fs.readFileSync(path.join(ROOT, 'public', 'js', 'mobile.js'), 'utf8');
const AUTH_ERRORS_SRC = fs.readFileSync(path.join(ROOT, 'public', 'js', 'auth-errors.js'), 'utf8');
const UNREAD_BADGE_SRC = fs.readFileSync(path.join(ROOT, 'public', 'js', 'unread-badge.js'), 'utf8');

const tick = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(predicate, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await tick(20);
  }
  return predicate();
}

async function startDesktopShell(username = 'bob', { partners = ['alice', 'carol'], histories = {} } = {}) {
  const httpServer = http.createServer();
  const io = new Server(httpServer);

  let serverSocket = null;
  const dmReads = [];
  io.on('connection', socket => {
    serverSocket = socket;
    socket.on('dmRead', payload => dmReads.push(payload));
  });

  await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${httpServer.address().port}`;

  const dom = new JSDOM(INDEX_HTML, {
    url: 'http://127.0.0.1/arena',
    pretendToBeVisual: true,
    runScripts: 'dangerously'
  });
  const win = dom.window;

  win.localStorage.setItem('cw_session_v1', JSON.stringify({ username, display: username }));

  win.fetch = async (targetUrl, options) => {
    const u = String(targetUrl);
    const body = options && options.body ? JSON.parse(options.body) : {};
    if (u.includes('/api/dm/partners')) {
      return { ok: true, json: async () => ({ ok: true, partners }) };
    }
    if (u.includes('/api/dm/history')) {
      const messages = histories[body.b] || [];
      return { ok: true, json: async () => ({ ok: true, messages, oldest: null, hasMore: false }) };
    }
    return { ok: true, json: async () => ({ ok: true, messages: [], partners: [], users: [] }) };
  };

  const socket = connectClient(url, { transports: ['websocket'] });
  await new Promise(resolve => socket.on('connect', resolve));
  await tick();
  win.socket = socket;

  win.eval(UNREAD_BADGE_SRC);
  win.eval(UTILS_SRC);
  win.eval(SCROLL_BACK_SRC);
  win.eval(PM_SRC);
  win.eval(DM_TOGGLE_SRC);

  return {
    win,
    doc: win.document,
    dmReads,
    deliver: pm => serverSocket.emit('privateMessage', pm),
    unreadMap: () => JSON.parse(win.localStorage.getItem('cw_dm_unread') || '{}'),
    async close() {
      socket.close();
      io.close();
      await new Promise(resolve => httpServer.close(resolve));
      win.close();
    }
  };
}

async function startMobileShell(username = 'bob', { partners = ['alice', 'carol'], histories = {} } = {}) {
  const dom = new JSDOM(MOBILE_HTML, {
    url: 'http://127.0.0.1/mobile.html',
    pretendToBeVisual: true,
    runScripts: 'dangerously'
  });
  const win = dom.window;

  const sockets = [];
  win.io = () => {
    const handlers = {};
    const sock = {
      on: (event, fn) => { (handlers[event] = handlers[event] || []).push(fn); },
      emit: (event, data) => { sock.emitted.push({ event, data }); },
      emitted: [],
      fire: (event, data) => (handlers[event] || []).slice().forEach(fn => fn(data)),
      handlers
    };
    sockets.push(sock);
    return sock;
  };

  win.fetch = async (targetUrl, options) => {
    const u = String(targetUrl);
    const body = options && options.body ? JSON.parse(options.body) : {};
    if (u.includes('/api/dm/partners')) {
      return { ok: true, json: async () => ({ ok: true, partners }) };
    }
    if (u.includes('/api/dm/history')) {
      const messages = histories[body.b] || [];
      return { ok: true, json: async () => ({ ok: true, messages, oldest: null, hasMore: false }) };
    }
    return {
      ok: true,
      json: async () => ({ ok: true, messages: [], partners: [], users: [], stories: [] })
    };
  };

  win.localStorage.setItem('cw_session_v1', JSON.stringify({ username, display: username }));
  win.renderMessageAvatar = (from, display) =>
    `<div class="avatar-fallback">${String(display || from || '?')[0]}</div>`;

  win.eval(UNREAD_BADGE_SRC);
  win.eval(SCROLL_BACK_SRC);
  win.eval(AUTH_ERRORS_SRC);
  win.eval(MOBILE_SRC);

  await new Promise(resolve => {
    if (win.document.readyState !== 'loading') return resolve();
    win.document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
  });

  win.document.getElementById('confirmBtn').click();
  await waitFor(() => sockets.length >= 2, 2000);

  return {
    win,
    doc: win.document,
    async close() {
      await tick(150);
      win.close();
    }
  };
}

test('desktop shell combines the DM list on the left and chat pane on the right', async () => {
  const app = await startDesktopShell('bob', {
    partners: ['alice', 'carol'],
    histories: {
      alice: [{ id: 'a1', from: 'alice', to: 'bob', text: 'Hey from Alice', time: new Date() }],
      carol: [{ id: 'c1', from: 'carol', to: 'bob', text: 'Hey from Carol', time: new Date() }]
    }
  });

  try {
    const { doc } = app;
    const dmSidebar = doc.getElementById('dmSidebar');
    const dmChatPane = doc.getElementById('dmChatPane');
    const dmEmptyState = doc.getElementById('dmEmptyState');

    assert.ok(dmSidebar.querySelector('.dm-combined-list-pane #dmSidebarList'), 'DM list sits inside the left pane');
    assert.ok(dmSidebar.querySelector('.dm-combined-chat-pane'), 'chat pane sits on the right inside #dmSidebar');
    assert.equal(
      dmSidebar.querySelector('.dm-combined-body').firstElementChild.classList.contains('dm-combined-list-pane'),
      true,
      'DM list pane precedes the chat pane (left side)'
    );

    // Click DMs button to open the combined popup
    doc.getElementById('btnDMs').click();
    assert.equal(dmSidebar.style.display, 'flex');
    assert.notEqual(dmEmptyState.style.display, 'none');

    await waitFor(() => doc.querySelectorAll('#dmSidebarList .dm-sidebar-item').length === 2);

    // Click Alice on the left
    const dmList = doc.getElementById('dmSidebarList');
    const aliceItem = () => dmList.querySelector('[data-dm-partner="alice"]');
    const carolItem = () => dmList.querySelector('[data-dm-partner="carol"]');
    aliceItem().click();

    assert.equal(dmSidebar.style.display, 'flex', 'DM list stays open when clicking a name');
    assert.equal(dmEmptyState.style.display, 'none', 'empty state hides once a chat is chosen');
    assert.ok(aliceItem().classList.contains('active'), 'Alice is highlighted in the left list');

    const aliceWin = () => dmChatPane.querySelector('#pmWindow_alice');
    assert.ok(aliceWin(), 'Alice chat mounts inside the right-side chat pane');
    await waitFor(() => (doc.getElementById('pmBody_alice')?.textContent || '').includes('Hey from Alice'));

    // Type an unsent draft for Alice before switching
    doc.getElementById('pmInput_alice').value = 'draft for alice';

    // Click Carol on the left -> switches right pane to Carol
    carolItem().click();

    assert.equal(dmSidebar.style.display, 'flex', 'DM list remains open on switch');
    assert.equal(dmChatPane.querySelector('#pmWindow_alice'), null, 'previous chat window is replaced');
    assert.ok(dmChatPane.querySelector('#pmWindow_carol'), 'Carol chat mounts on the right');
    assert.ok(carolItem().classList.contains('active'), 'Carol is now active on the left');
    assert.ok(!aliceItem().classList.contains('active'), 'Alice is no longer active');
    await waitFor(() => (doc.getElementById('pmBody_carol')?.textContent || '').includes('Hey from Carol'));

    // While viewing Carol, an incoming DM from Alice increments Alice's unread instead of marking read
    app.deliver({ id: 'a2', from: 'alice', to: 'bob', text: 'ping while away', time: new Date() });
    await waitFor(() => app.unreadMap().alice === 1);
    assert.equal(app.unreadMap().carol, undefined);

    // Click back to Alice -> unread clears and unsent draft is restored
    aliceItem().click();
    await waitFor(() => (doc.getElementById('pmBody_alice')?.textContent || '').includes('Hey from Alice'));
    assert.equal(app.unreadMap().alice, undefined);
    assert.equal(doc.getElementById('pmInput_alice').value, 'draft for alice');

    // Closing the combined DM popup cleans up the active right-side chat
    doc.getElementById('closeDmSidebar').click();
    assert.equal(dmSidebar.style.display, 'none');
    assert.equal(dmChatPane.querySelector('.pm-window'), null);
    assert.equal(dmEmptyState.style.display, 'flex');

    // A message arriving while the combined popup is closed increments unread
    app.deliver({ id: 'a3', from: 'alice', to: 'bob', text: 'while closed', time: new Date() });
    await waitFor(() => app.unreadMap().alice === 1);
  } finally {
    await app.close();
  }
});

test('opening a DM directly from a profile/PM button opens the combined window with that chat active', async () => {
  const app = await startDesktopShell('bob', {
    partners: ['alice'],
    histories: {
      dave: [{ id: 'd1', from: 'dave', to: 'bob', text: 'Challenge accepted', time: new Date() }]
    }
  });

  try {
    const { win, doc } = app;
    win.openPrivateWindow('dave');

    assert.equal(doc.getElementById('dmSidebar').style.display, 'flex');
    assert.ok(doc.getElementById('dmChatPane').querySelector('#pmWindow_dave'));
    await waitFor(() => (doc.getElementById('pmBody_dave')?.textContent || '').includes('Challenge accepted'));
    await waitFor(() => !!doc.getElementById('dmSidebarList').querySelector('[data-dm-partner="dave"].active'));
  } finally {
    await app.close();
  }
});

test('mobile shell combines the DM list on the left and switches chat on the right', async () => {
  const app = await startMobileShell('bob', {
    partners: ['alice', 'carol'],
    histories: {
      alice: [{ id: 'a1', from: 'alice', to: 'bob', text: 'Mobile Alice msg', time: new Date() }],
      carol: [{ id: 'c1', from: 'carol', to: 'bob', text: 'Mobile Carol msg', time: new Date() }]
    }
  });

  try {
    const { doc } = app;
    const dmPopup = doc.getElementById('dmPopup');
    const dmSidebar = doc.getElementById('dmSidebar');

    assert.ok(dmPopup.contains(dmSidebar), 'mobile DM sidebar lives inside #dmPopup');

    doc.getElementById('btnDMs').click();
    assert.equal(dmPopup.style.display, 'flex');
    assert.ok(dmPopup.classList.contains('dm-no-partner'), 'shows empty state before a name is tapped');

    await waitFor(() => doc.querySelectorAll('#dmSidebarList .dm-row').length === 2);

    const aliceRow = () => doc.querySelector('#dmSidebarList .dm-row[data-dm-partner="alice"]');
    const carolRow = () => doc.querySelector('#dmSidebarList .dm-row[data-dm-partner="carol"]');

    aliceRow().click();
    assert.ok(!dmPopup.classList.contains('dm-no-partner'));
    assert.notEqual(dmSidebar.style.display, 'none', 'left DM list stays visible');
    assert.equal(doc.getElementById('dmTitle').textContent, '@alice');
    await waitFor(() => (doc.getElementById('dmMessages')?.textContent || '').includes('Mobile Alice msg'));
    assert.ok(aliceRow().classList.contains('active'));

    carolRow().click();
    assert.equal(doc.getElementById('dmTitle').textContent, '@carol');
    await waitFor(() => (doc.getElementById('dmMessages')?.textContent || '').includes('Mobile Carol msg'));
    assert.ok(carolRow().classList.contains('active'));
    assert.ok(!aliceRow().classList.contains('active'));
  } finally {
    await app.close();
  }
});

test('desktop DM window is moveable and shares the same z-index level as Arena chat', async () => {
  const app = await startDesktopShell('bob', { partners: ['alice'] });

  try {
    const { win, doc } = app;
    win.eval(CHAT_SRC);

    // Ensure viewport bounds allow dragging in JSDOM
    Object.defineProperty(win, 'innerWidth', { value: 1400, configurable: true });
    Object.defineProperty(win, 'innerHeight', { value: 900, configurable: true });

    const dmSidebar = doc.getElementById('dmSidebar');
    const chatPopup = doc.getElementById('chatPopup');

    assert.ok(dmSidebar.classList.contains('dm-combined-window'), 'DM window uses floating window class');
    assert.ok(!dmSidebar.classList.contains('modal-overlay'), 'DM window is not a blocking modal overlay');
    assert.match(DESKTOP_CSS, /#dmSidebar\.dm-combined-window\{[^}]*z-index:50;/, 'DM window shares base z-index 50 with .chat-popup');

    dmSidebar.getBoundingClientRect = () => ({ left: 28, top: 252, width: 760, height: 620, right: 788, bottom: 872 });
    Object.defineProperty(dmSidebar, 'offsetWidth', { value: 760, configurable: true });
    Object.defineProperty(dmSidebar, 'offsetHeight', { value: 620, configurable: true });
    chatPopup.getBoundingClientRect = () => ({ left: 722, top: 252, width: 650, height: 620, right: 1372, bottom: 872 });
    Object.defineProperty(chatPopup, 'offsetWidth', { value: 650, configurable: true });
    Object.defineProperty(chatPopup, 'offsetHeight', { value: 620, configurable: true });

    // Open Arena Chat, then open DM Window — DM Window rises above Arena Chat in the 50+ band
    doc.getElementById('btnOpenChat').click();
    const zChatFirst = Number(chatPopup.style.zIndex);
    assert.ok(zChatFirst > 50 && zChatFirst < 9900, `Arena Chat z-index (${zChatFirst}) is in the chat layer`);

    doc.getElementById('btnDMs').click();
    const zDmSecond = Number(dmSidebar.style.zIndex);
    assert.ok(zDmSecond > zChatFirst && zDmSecond < 9900, `DM window (${zDmSecond}) rises above Arena Chat (${zChatFirst}) while staying below modals`);

    // Clicking Arena Chat brings Arena Chat back above the DM window
    chatPopup.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 800, clientY: 300 }));
    const zChatRaised = Number(chatPopup.style.zIndex);
    assert.ok(zChatRaised > zDmSecond && zChatRaised < 9900, 'clicking Arena Chat brings it above the DM window');
    doc.dispatchEvent(new win.MouseEvent('mouseup', { bubbles: true }));

    // Dragging the DM window header moves the DM window and brings it back to front
    const header = dmSidebar.querySelector('.side-panel-header');
    header.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 120, clientY: 270 }));
    assert.ok(dmSidebar.classList.contains('dm-dragging'));
    assert.ok(Number(dmSidebar.style.zIndex) > zChatRaised, 'dragging DM window raises it above Arena Chat');

    doc.dispatchEvent(new win.MouseEvent('mousemove', { bubbles: true, clientX: 270, clientY: 220 }));
    assert.equal(dmSidebar.style.left, '178px');
    assert.equal(dmSidebar.style.top, '202px');

    // Clamps inside viewport bounds if dragged past the bottom/right edge
    doc.dispatchEvent(new win.MouseEvent('mousemove', { bubbles: true, clientX: 2000, clientY: 2000 }));
    assert.equal(dmSidebar.style.left, '640px');
    assert.equal(dmSidebar.style.top, '280px');

    doc.dispatchEvent(new win.MouseEvent('mouseup', { bubbles: true }));
    assert.ok(!dmSidebar.classList.contains('dm-dragging'));

    // Further mousemove after mouseup must not move the window
    doc.dispatchEvent(new win.MouseEvent('mousemove', { bubbles: true, clientX: 400, clientY: 400 }));
    assert.equal(dmSidebar.style.left, '640px');
    assert.equal(dmSidebar.style.top, '280px');
  } finally {
    await app.close();
  }
});
