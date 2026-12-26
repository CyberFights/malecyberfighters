/* ============================================================
   features-core.js — the shared base for the feature modules
   ------------------------------------------------------------
   The site's pages are hand-written classic scripts that share one
   global scope, but the desktop page and the mobile page each keep
   their own session/socket helpers (utils.js vs the mobile IIFE).
   The feature modules added alongside them (LFG, challenges, match
   record, achievements, preferences, message extras, room
   moderation) need the same three things on both pages:

     • who is signed in   — read from the same keys and the same three
                            storage layers every existing script
                            already uses (see session() below)
     • an authenticated
       fetch              — cookie or bearer token, exactly like
                            utils.js authFetch
     • a popup + toast
       scaffold           — one markup/CSS vocabulary
                            (features.css) shared by all of them

   Everything lives under window.MCF and degrades to a no-op when
   a page does not carry the matching markup, so a script can be
   included anywhere without breaking it.
============================================================ */
(function () {
  'use strict';

  if (window.MCF) return;

  var SESSION_KEYS = ['cw_session_v1', 'currentUser'];
  var TOKEN_KEY = 'cw_token_v1';

  /* Where the session lives.
     utils.js and mobile.js write every session value to localStorage *and*
     sessionStorage, and keep an in-memory copy for the browsers that refuse
     both (Safari's private windows, a WebView with storage switched off, a
     profile that has run out of quota). The member stays signed in in all of
     those cases, because their own getSession() falls back the same way — so
     reading localStorage alone here told signed-in members to sign in. Read
     the same three layers, and the page's own helper first. */
  var memoryStorage = {};

  function rawGet(key) {
    var value = null;
    try {
      if (typeof localStorage !== 'undefined') value = localStorage.getItem(key);
    } catch (e) { /* that layer is blocked — try the next */ }
    if (value != null) return value;
    try {
      if (typeof sessionStorage !== 'undefined') value = sessionStorage.getItem(key);
    } catch (e) { /* blocked too */ }
    if (value != null) return value;
    return Object.prototype.hasOwnProperty.call(memoryStorage, key) ? memoryStorage[key] : null;
  }

  function rawSet(key, value) {
    var str = String(value);
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(key, str);
    } catch (e) { /* blocked — try the next */ }
    try {
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(key, str);
    } catch (e) { /* blocked too */ }
    memoryStorage[key] = str;
  }

  /** The cached record for one key, from whichever layer the page kept it in. */
  function storedRecord(key) {
    var parsed = null;
    if (typeof window.safeStorageGet === 'function') {
      try {
        var safe = window.safeStorageGet(key);
        parsed = safe ? JSON.parse(safe) : null;
      } catch (e) { parsed = null; }
    }
    if (!parsed) {
      try {
        var raw = rawGet(key);
        parsed = raw ? JSON.parse(raw) : null;
      } catch (e) { parsed = null; }
    }
    return parsed;
  }

  function session() {
    // The page's own getSession() already resolves all three layers; use it
    // when it exists so this module can never disagree with the rest of the UI.
    if (typeof window.getSession === 'function') {
      try {
        var current = window.getSession();
        if (current && current.username) return current;
      } catch (e) { /* fall through to the record lookup */ }
    }
    for (var i = 0; i < SESSION_KEYS.length; i++) {
      var cached = storedRecord(SESSION_KEYS[i]);
      if (cached && cached.username) return cached;
    }
    return null;
  }

  function sessionToken() {
    if (typeof window.getSessionToken === 'function') {
      try {
        var token = window.getSessionToken();
        if (token) return token;
      } catch (e) { /* fall through */ }
    }
    if (typeof window.safeStorageGet === 'function') {
      try {
        var safe = window.safeStorageGet(TOKEN_KEY);
        if (safe) return safe;
      } catch (e) { /* fall through */ }
    }
    return rawGet(TOKEN_KEY) || null;
  }

  /**
   * Re-cache a member record the server has just confirmed, through the
   * page's own writer when there is one, so every reader — this module
   * included — sees the same session again.
   */
  function remember(user) {
    if (!user || !user.username) return null;
    var raw = JSON.stringify(user);
    var written = false;
    if (typeof window.setSession === 'function') {
      try { window.setSession(user); written = true; } catch (e) { /* use the plain write */ }
    }
    if (!written && typeof window.safeStorageSet === 'function') {
      try { window.safeStorageSet(SESSION_KEYS[0], raw); written = true; } catch (e) { /* plain write */ }
    }
    if (!written) rawSet(SESSION_KEYS[0], raw);
    // The legacy key too: some screens still read currentUser first.
    if (typeof window.safeStorageSet === 'function') {
      try { window.safeStorageSet('currentUser', raw); } catch (e) { rawSet('currentUser', raw); }
    } else {
      rawSet('currentUser', raw);
    }
    return user;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /** fetch() with the session token attached (cookie already rides along). */
  function authFetch(url, options) {
    options = options || {};
    var headers = Object.assign({}, options.headers || {});
    var token = sessionToken();
    if (token && !headers.Authorization) headers.Authorization = 'Bearer ' + token;
    if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    options.headers = headers;
    options.credentials = options.credentials || 'same-origin';
    return fetch(url, options);
  }

  function getJSON(url) {
    return authFetch(url).then(function (res) { return res.json(); }).catch(function () { return null; });
  }

  function postJSON(url, body, method) {
    return authFetch(url, {
      method: method || 'POST',
      body: JSON.stringify(body || {})
    }).then(function (res) { return res.json(); }).catch(function () { return null; });
  }

  /* ---------- popup scaffold ---------- */

  var openPopups = [];

  /**
   * Build a modal popup. Returns { el, body, close, setTitle }.
   *
   * The caller owns the body's markup; the scaffold owns the chrome (title,
   * close button, overlay, Escape handling) so every feature popup behaves
   * the same way.
   */
  function popup(opts) {
    opts = opts || {};
    var overlay = document.createElement('div');
    overlay.className = 'mcf-modal' + (opts.wide ? ' mcf-modal-wide' : '');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    if (opts.label) overlay.setAttribute('aria-label', opts.label);

    var panel = document.createElement('div');
    panel.className = 'mcf-modal-panel';

    var header = document.createElement('div');
    header.className = 'mcf-modal-header';
    header.innerHTML =
      '<h3 class="mcf-modal-title"></h3>' +
      '<button type="button" class="mcf-modal-close" aria-label="Close">✕</button>';
    panel.appendChild(header);

    var body = document.createElement('div');
    body.className = 'mcf-modal-body';
    panel.appendChild(body);

    overlay.appendChild(panel);
    document.body.appendChild(overlay);

    var titleEl = header.querySelector('.mcf-modal-title');
    if (opts.title) titleEl.textContent = opts.title;

    function close() {
      overlay.classList.remove('mcf-open');
      document.removeEventListener('keydown', overlay._mcfKeydown);
      var index = openPopups.indexOf(api);
      if (index !== -1) openPopups.splice(index, 1);
      // Let the fade-out finish before the node goes away.
      setTimeout(function () { overlay.remove(); }, 180);
      if (typeof opts.onClose === 'function') opts.onClose();
    }

    var api = {
      el: overlay,
      body: body,
      close: close,
      setTitle: function (text) { titleEl.textContent = text; }
    };

    header.querySelector('.mcf-modal-close').addEventListener('click', close);
    overlay.addEventListener('mousedown', function (e) {
      if (e.target === overlay) close();
    });
    overlay._mcfKeydown = function (e) {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', overlay._mcfKeydown);

    openPopups.push(api);
    requestAnimationFrame(function () { overlay.classList.add('mcf-open'); });

    return api;
  }

  /* ---------- toasts ---------- */

  var toastRoot = null;

  function toast(message, kind) {
    try {
      if (!toastRoot) {
        toastRoot = document.createElement('div');
        toastRoot.className = 'mcf-toast-root';
        document.body.appendChild(toastRoot);
      }
      var el = document.createElement('div');
      el.className = 'mcf-toast' + (kind ? ' mcf-toast-' + kind : '');
      el.textContent = String(message);
      toastRoot.appendChild(el);
      requestAnimationFrame(function () { el.classList.add('mcf-toast-in'); });
      setTimeout(function () {
        el.classList.remove('mcf-toast-in');
        setTimeout(function () { el.remove(); }, 300);
      }, 4200);
    } catch (e) { /* toasts are decoration; never fatal */ }
  }

  /* ---------- misc helpers ---------- */

  function timeLabel(value) {
    try {
      var date = value ? new Date(value) : null;
      if (!date || isNaN(date.getTime())) return '';
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return '';
    }
  }

  function dateLabel(value) {
    try {
      var date = value ? new Date(value) : null;
      if (!date || isNaN(date.getTime())) return '';
      return date.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
    } catch (e) {
      return '';
    }
  }

  /**
   * The federation a member belongs to, as its display name — or '' when they
   * are in none. Every record the server hands out carries `federation` as
   * { id, name, role, joinedAt } (see sessionUserPayload / /api/allUsers), and
   * the profile windows use this so they all read it the same way.
   */
  function federationName(user) {
    var federation = user && user.federation;
    if (!federation || !federation.name) return '';
    return String(federation.name).trim();
  }

  /** "2h ago" style relative label, used by presence + boards. */
  function agoLabel(value) {
    try {
      var date = value ? new Date(value) : null;
      if (!date || isNaN(date.getTime())) return '';
      var seconds = Math.floor((Date.now() - date.getTime()) / 1000);
      if (seconds < 45) return 'just now';
      var minutes = Math.floor(seconds / 60);
      if (minutes < 60) return minutes + 'm ago';
      var hours = Math.floor(minutes / 60);
      if (hours < 24) return hours + 'h ago';
      var days = Math.floor(hours / 24);
      if (days < 30) return days + 'd ago';
      return dateLabel(date);
    } catch (e) {
      return '';
    }
  }

  window.MCF = {
    session: session,
    sessionToken: sessionToken,
    remember: remember,
    authFetch: authFetch,
    getJSON: getJSON,
    postJSON: postJSON,
    popup: popup,
    toast: toast,
    escapeHtml: escapeHtml,
    federationName: federationName,
    timeLabel: timeLabel,
    dateLabel: dateLabel,
    agoLabel: agoLabel
  };
})();
