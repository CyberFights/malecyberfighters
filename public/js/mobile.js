/* Use the shared direct-first image loader. If a browser blocks an ImgBB /
 * Discord image, image-proxy.js retries it once through the same-origin proxy.
 * Falls back to the raw URL if that helper has not loaded. */
function mobileImgSrc(value) {
  if (typeof window !== 'undefined' && typeof window.imgSrc === 'function') return window.imgSrc(value);
  return value == null ? '' : String(value);
}

/* =========================================================================
   mobile.js — CLEAN single-file client for /public/mobile.html

   ONE consolidated, strict-mode IIFE containing:
     - the original/orphan mobile.js (the complete client: shared DOM
       helpers, socket orchestration, profile/story/relationship/admin
       flows, lifecycle + window debug surface) as the canonical base, and
     - the 12 per-feature *-mobile.js modules (DM/PM, rooms, availability,
       image upload, admin auth, roster rendering, ...) merged in.

   To keep one coherent scope, any module top-level declaration whose name is
   already defined (by the orphan or an earlier module) is dropped, so each
   identifier is declared exactly once. Shared helpers ($, show, hide,
   getSession, escapeHtml, logout, setSession, openPrivateWindow,
   updateDMListSidebar, ...) resolve to the orphan's canonical versions.
   ========================================================================= */

(function () {
  "use strict";

  /* ===================== ORIGINAL mobile.js (canonical base) ===================== */

  "use strict";

  /* ---------------------------------------------------------------------
     DOM helpers
     --------------------------------------------------------------------- */
  const $ = id => document.getElementById(id);

  function show(el) {
    if (!el) return;
    if (el.hasAttribute("data-dialog-a11y") && window.MCFDialogAccessibility) {
      window.MCFDialogAccessibility.open(el);
      return;
    }
    el.style.display = el.dataset.display || "flex";
    el.style.visibility = "visible";
    el.style.pointerEvents = "auto";
  }

  function hide(el) {
    if (!el) return;
    if (el.hasAttribute("data-dialog-a11y") && window.MCFDialogAccessibility) {
      window.MCFDialogAccessibility.close(el);
      return;
    }
    el.style.display = "none";
    el.style.visibility = "hidden";
    el.style.pointerEvents = "none";
  }

  // Media can increase scrollHeight after a message is rendered. Re-apply the
  // bottom position after layout and once embedded media reports its size.
  function scrollChatToBottom(element) {
    if (!element) return;
    const scroll = () => { element.scrollTop = element.scrollHeight; };
    scroll();
    requestAnimationFrame(() => {
      scroll();
      requestAnimationFrame(scroll);
    });
    element.querySelectorAll('img, video').forEach(media => {
      if (!media.complete || (media.tagName === 'VIDEO' && !media.readyState)) {
        media.addEventListener('load', scroll, { once: true });
        media.addEventListener('loadedmetadata', scroll, { once: true });
      }
    });
  }

  function on(el, ev, fn) {
    if (!el) return;
    el.addEventListener(ev, fn);
  }

  function showId(id) { show($(id)); }
  function hideId(id) { hide($(id)); }

  /* ---------------------------------------------------------------------
     Fighter tags (window.Tags + window.ProfileTags)
     The pickers are built when a modal opens and read back on save, so a
     member's picks travel with every register / profile-update payload.
     --------------------------------------------------------------------- */
  function buildTagPicker(containerId, selected) {
    const slot = $(containerId);
    if (!slot || !window.ProfileTags) return null;
    return window.ProfileTags.renderPicker(slot, { selected: selected, idPrefix: containerId });
  }

  function tagSelection(containerId) {
    const slot = $(containerId);
    if (!slot || !window.ProfileTags) return undefined;
    return window.ProfileTags.pickerSelection(slot);
  }

  function tagChips(containerId, selection, empty) {
    if (!window.ProfileTags) return;
    window.ProfileTags.renderChips($(containerId), selection, { empty: empty });
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value).replace(/[&<>"']/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[c]);
  }

  // GIF / short video attachment (member upload OR AI-generated media).
  function mobileClipHtml(msg) {
    if (!msg || !msg.clipUrl) return "";
    const url = escapeHtml(msg.clipUrl);
    return msg.clipType === "gif"
      ? `<img src="${url}" class="chat-clip" alt="GIF clip" data-url="${url}">`
      : `<video src="${url}" class="chat-clip" controls playsinline preload="metadata"></video>`;
  }

  function bindMobileClipClicks(root) {
    root.querySelectorAll('.chat-clip[alt="GIF clip"]').forEach(el => {
      el.addEventListener("click", () => window.open(el.dataset.url || el.src, "_blank"));
    });
  }

  function debounce(fn, wait = 250) {
    let t;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), wait);
    };
  }

  function timeLabel(value) {
    const d = value ? new Date(value) : new Date();
    return isNaN(d.getTime()) ? "" : d.toLocaleTimeString();
  }

  function initials(name) {
    return String(name || "U").trim().charAt(0).toUpperCase() || "U";
  }

  function avatarHtml(user, size = 36) {
    const name = user && (user.display || user.username || user.from);
    if (user && user.imageUrl) {
      return `<img src="${escapeHtml(mobileImgSrc(user.imageUrl))}" alt="${escapeHtml(name)}"
              style="width:${size}px;height:${size}px;border-radius:50%;object-fit:cover">`;
    }
    return `<div class="avatar-fallback" style="width:${size}px;height:${size}px;border-radius:50%">${escapeHtml(initials(name))}</div>`;
  }

  function normalizeProfilePhotos(photos) {
    if (!Array.isArray(photos)) return [];

    const safeUrls = photos.map(photo => {
      try {
        const url = new URL(String(photo || "").trim());
        const isImgBB = url.hostname === "ibb.co" || url.hostname.endsWith(".ibb.co");
        return url.protocol === "https:" && isImgBB ? url.href : "";
      } catch (_) {
        return "";
      }
    }).filter(Boolean);

    return [...new Set(safeUrls)];
  }

  /*
     Extra profile photos open in their own popup window instead of a new
     browser tab. Passing window features (width/height) is what makes
     browsers open a real popup window — window.open without features
     behaves exactly like a target="_blank" link and opens a tab.
     (Phone browsers have no separate windows, so they still show a tab.)
  */
  function openProfilePhotoPopup(url) {
    const screen = window.screen || {};
    const width = Math.max(320, Math.min(760, Math.round((screen.width || 1024) * 0.6)));
    const height = Math.max(400, Math.min(960, Math.round((screen.height || 800) * 0.8)));
    const left = Math.max(0, Math.round(((screen.width || width) - width) / 2));
    const top = Math.max(0, Math.round(((screen.height || height) - height) / 4));

    window.open(url, "_blank", [
      "popup=yes",
      `width=${width}`,
      `height=${height}`,
      `left=${left}`,
      `top=${top}`,
      "noopener",
      "noreferrer"
    ].join(","));
  }

  function renderProfilePhotoGallery(container, photos, emptyText = "No extra photos yet") {
    if (!container) return;
    container.replaceChildren();

    const urls = normalizeProfilePhotos(photos);
    if (!urls.length) {
      const empty = document.createElement("div");
      empty.className = "small muted profile-photo-empty";
      empty.textContent = emptyText;
      container.appendChild(empty);
      return;
    }

    urls.forEach((url, index) => {
      const link = document.createElement("a");
      link.className = "profile-photo-tile";
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.setAttribute("aria-label", `Open profile photo ${index + 1}`);

      /* A plain click opens the photo in its own popup window. The tile stays
         a real link so middle-click, modified clicks and the context menu keep
         the browser's normal open-in-new-tab behaviour. */
      link.addEventListener("click", event => {
        if (event.defaultPrevented) return;
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        openProfilePhotoPopup(url);
      });

      const image = document.createElement("img");
      image.src = mobileImgSrc(url);
      image.alt = `Profile photo ${index + 1}`;
      image.loading = "lazy";
      image.referrerPolicy = "no-referrer";

      link.appendChild(image);
      container.appendChild(link);
    });
  }

  /* ---------------------------------------------------------------------
     Network helpers
     --------------------------------------------------------------------- */
  async function getJSON(url) {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    const data = await res.json().catch(() => null);
    if (!data) throw new Error("bad_response");
    return data;
  }

  async function postJSON(url, body) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    });
    const data = await res.json().catch(() => null);
    if (!data) throw new Error("bad_response");
    return data;
  }

  async function uploadImage(file) {
    if (!file) return null;
    const form = new FormData();
    // must be "image": server uses multer.single('image')
    form.append("image", file);
    const res = await fetch("/api/upload-image", { method: "POST", body: form });
    const data = await res.json().catch(() => null);
    if (!data || !data.ok) return null;
    return data.imageUrl || null;
  }

  /* ---------------------------------------------------------------------
     Session
     --------------------------------------------------------------------- */
  const SESSION_KEY = "cw_session_v1";
  const _mobileMemoryStore = {};

  function safeMobileStorageGet(key) {
    try {
      if (typeof localStorage !== "undefined") {
        const v = localStorage.getItem(key);
        if (v !== null && v !== undefined) return v;
      }
    } catch (e) {}
    try {
      if (typeof sessionStorage !== "undefined") {
        const v = sessionStorage.getItem(key);
        if (v !== null && v !== undefined) return v;
      }
    } catch (e) {}
    return Object.prototype.hasOwnProperty.call(_mobileMemoryStore, key) ? _mobileMemoryStore[key] : null;
  }

  function safeMobileStorageSet(key, value) {
    const str = String(value);
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(key, str);
      }
    } catch (e) {}
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.setItem(key, str);
      }
    } catch (e) {}
    _mobileMemoryStore[key] = str;
  }

  function safeMobileStorageRemove(key) {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.removeItem(key);
      }
    } catch (e) {}
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.removeItem(key);
      }
    } catch (e) {}
    delete _mobileMemoryStore[key];
  }

  function getSession() {
    try {
      const raw = safeMobileStorageGet(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function setSession(user) {
    if (!user) {
      safeMobileStorageRemove(SESSION_KEY);
      safeMobileStorageRemove("currentUser");
      clearSessionToken();
      announceSessionChange(null);
      return;
    }
    safeMobileStorageSet(SESSION_KEY, JSON.stringify(user));
    safeMobileStorageSet("currentUser", JSON.stringify(user));
    announceSessionChange(user);
  }

  /* Same announcement utils.js makes, so member-only controls behave the same
     on this page as on the desktop one. */
  function announceSessionChange(user) {
    try {
      document.dispatchEvent(new CustomEvent("mcf:session", {
        detail: { username: (user && user.username) ? user.username : null }
      }));
    } catch (e) { /* no CustomEvent, no announcement */ }
  }

  /* The credential. The record above is only what the UI renders; this token is
     what the server resolves to a member, on every request and on the socket
     handshake. See utils.js for the longer note. */
  const TOKEN_KEY = "cw_token_v1";

  function setSessionToken(token) {
    if (token) safeMobileStorageSet(TOKEN_KEY, String(token));
    else safeMobileStorageRemove(TOKEN_KEY);
  }

  function getSessionToken() {
    try { return safeMobileStorageGet(TOKEN_KEY) || null; } catch (e) { return null; }
  }

  function clearSessionToken() {
    safeMobileStorageRemove(TOKEN_KEY);
  }

  /** Headers carrying the session where the cookie cannot (cross-origin app). */
  function authHeaders(extra) {
    const token = getSessionToken();
    const headers = Object.assign({}, extra);
    if (token) headers["Authorization"] = "Bearer " + token;
    return headers;
  }

  /** A fetch that always carries the session, cookie or bearer. */
  function authFetch(url, options) {
    const opts = Object.assign({}, options);
    opts.credentials = opts.credentials || "same-origin";
    opts.headers = authHeaders(opts.headers);
    return fetch(url, opts);
  }

  function statOf(user, key) {
    if (!user) return 0;
    if (user.stats && user.stats[key] != null) return Number(user.stats[key]) || 0;
    if (user[key] != null) return Number(user[key]) || 0;
    return 0;
  }

  /* ---------------------------------------------------------------------
     Shared state
     --------------------------------------------------------------------- */
  const state = {
    ageGatePassed: false,
    socket: null,
    onlineUsers: [],      // presence feed (online only)
    allUsers: [],         // /api/allUsers cache
    rooms: [],
    rosterPage: 1,
    rosterPerPage: 10,
    dmPartner: null,
    dmUnread: {},         // username -> count
    roomUnread: {},       // roomId -> count
    legalLoaded: {}
  };

  const ROSTER_ENDPOINT = "/api/allUsers";

  function directoryUser(username) {
    if (!username) return null;
    if (state.session && state.session.username === username) {
      const found = state.allUsers.find(u => u.username === username) ||
                    state.onlineUsers.find(u => u.username === username);
      return Object.assign({}, state.session, found || {});
    }
    return state.allUsers.find(u => u.username === username) ||
           state.onlineUsers.find(u => u.username === username) ||
           null;
  }

  function isOnline(username) {
    return state.onlineUsers.some(u => u.username === username);
  }

  /* ---------------------------------------------------------------------
     Screen / visibility management
     --------------------------------------------------------------------- */
  function showAuthScreen() {
    const auth = $("authScreen");
    if (auth) {
      auth.dataset.display = "flex";
      show(auth);
    }
    hide($("mainUI"));
  }

  function showMainUI() {
    hide($("ageGate"));
    hide($("authScreen"));
    const main = $("mainUI");
    if (main) {
      main.dataset.display = "block";
      show(main);
    }
  }

  function ensureStartupVisibility() {
    const ageGate = $("ageGate");
    const auth = $("authScreen");
    const main = $("mainUI");

    if (auth) auth.dataset.display = "flex";
    if (main) main.dataset.display = "block";

    if (state.ageGatePassed) {
      hide(ageGate);
      if (getSession()) showMainUI();
      else showAuthScreen();
      return;
    }

    if (ageGate) {
      ageGate.dataset.display = "flex";
      show(ageGate);
    }
    hide(auth);
    hide(main);
  }

  function confirmAgeAndProceed() {
    state.ageGatePassed = true;

    const ageGate = $("ageGate");
    const introGif = $("introGif");

    if (ageGate) {
      ageGate.style.transition = "opacity .4s";
      ageGate.style.opacity = "0";
      setTimeout(() => hide(ageGate), 420);
    }

    if (introGif) {
      introGif.style.display = "block";
      introGif.style.opacity = "1";
      setTimeout(() => {
        introGif.style.opacity = "0";
        setTimeout(() => { introGif.style.display = "none"; }, 700);
      }, 2500);
    }

    setTimeout(() => {
      if (getSession()) enterApp();
      else showAuthScreen();
    }, 450);
  }

  function enterApp() {
    const s = getSession();
    if (!s) {
      showAuthScreen();
      return;
    }
    showMainUI();

    const label = $("chatUserLabel");
    if (label) label.textContent = s.display || s.username;

    const nameEl = $("meName");
    if (nameEl) nameEl.textContent = s.display || s.username;
    const handleEl = $("meHandle");
    if (handleEl) handleEl.textContent = "@" + s.username;
    const meAvatar = $("meAvatar");
    if (meAvatar) meAvatar.innerHTML = avatarHtml(s, 48);

    initSocket();
    loadAllUsers();
    loadPublicMessages();
    updateDmSidebar();
  }

  /* ---------------------------------------------------------------------
     Socket.IO
     --------------------------------------------------------------------- */
  function initSocket() {
    if (state.socket) {
      socketLogin();
      return;
    }
    if (typeof io === "undefined") {
      console.warn("socket.io client not loaded — realtime features disabled");
      return;
    }

    const socket = io({
      path: "/socket.io",
      transports: ["websocket", "polling"],
      // Identity comes from the handshake, so no event has to carry a username.
      auth: cb => cb(getSessionToken() ? { token: getSessionToken() } : {})
    });
    state.socket = socket;

    socket.on("connect", socketLogin);

    socket.on("connect_error", err => {
      console.warn("socket connect_error:", err && err.message);
    });

    /* presence -------------------------------------------------------- */
    socket.on("presence", users => {
      state.onlineUsers = Array.isArray(users) ? users : [];
      mergeIntoDirectory(state.onlineUsers);
      renderOnlineList();
      renderRoster();
    });

    /* public chat ----------------------------------------------------- */
    socket.on("publicMessage", msg => {
      const s = getSession();
      if (s && msg && msg.from === s.username) return; // already rendered locally
      appendPublicMessage(msg);
    });
    socket.on("externalPublicMessage", msg => appendPublicMessage(msg));

    /* direct messages -------------------------------------------------- */
    // This page holds two socket.io connections (this one, and the global
    // `socket` declared further down the file). Both belong to the user's
    // delivery room, so the same DM can be delivered twice — the shared
    // seenDmIds set makes sure only one of the two handlers acts on it.
    socket.on("privateMessage", pm => {
      const s = getSession();
      if (!s || !pm) return;
      if (pm.id) {
        if (seenDmIds.has(pm.id)) return;
        seenDmIds.add(pm.id);
      }
      const other = pm.from === s.username ? pm.to : pm.from;
      const openPartner = activeDmPartner();
      if (openPartner && other === openPartner) {
        appendDmMessage(pm);
        markDmConversationRead(other);
      } else if (pm.from !== s.username) {
        bumpDmUnread(pm.from);
      }
    });

    /* DMs that arrived while no socket was connected (a message bridged in
       from Discord, the phone asleep) are counted on the server and sent here
       on connect — the live handler above never saw them. */
    socket.on("dmUnread", ({ counts } = {}) => applyServerUnread(counts));

    socket.on("pmError", ({ reason } = {}) => {
      alert(reason || "User not found");
    });

    socket.on("typingDM", ({ from }) => {
      if (state.dmPartner && from === state.dmPartner) {
        const el = $("dmTyping");
        if (el) { el.textContent = `${from} is typing...`; el.style.display = "block"; }
      }
    });

    socket.on("stopTypingDM", ({ from }) => {
      if (state.dmPartner && from === state.dmPartner) {
        const el = $("dmTyping");
        if (el) el.style.display = "none";
      }
    });

    /* rooms ------------------------------------------------------------ */
    socket.on("roomsList", rooms => {
      state.rooms = Array.isArray(rooms) ? rooms : [];
      renderRoomsSidebar();
    });

    // server emits { room, history }
    socket.on("roomHistory", payload => {
      const feed = $("roomFeed");
      if (!feed) return;
      const current = $("roomChatPopup") ? $("roomChatPopup").dataset.room : null;
      const room = payload && payload.room;
      if (room && current && String(room) !== String(current)) return;
      feed.innerHTML = "";
      const history = (payload && payload.history) || [];
      history.forEach(appendRoomMessage);
    });

    socket.on("roomJoinDenied", ({ room, reason } = {}) => {
      const popup = $("roomChatPopup");
      if (popup && String(popup.dataset.room) === String(room)) {
        popup.dataset.room = "";
        hideId("roomChatPopup");
        const members = $("roomMembersList");
        if (members) members.innerHTML = "";
      }
      alert(reason === "room_not_found"
        ? "This room is no longer available."
        : "You are not invited to this private room.");
    });

    socket.on("roomMessage", msg => {
      const popup = $("roomChatPopup");
      const current = popup ? popup.dataset.room : null;
      if (!current || !msg || String(msg.room) !== String(current)) {
        const s = getSession();
        const roomMuted = !!(window.MCFPreferences && window.MCFPreferences.isRoomMuted(msg && msg.room));
        if (!roomMuted && msg && msg.room && msg.type !== "system" && (!s || msg.from !== s.username)) {
          state.roomUnread[msg.room] = (state.roomUnread[msg.room] || 0) + 1;
          renderRoomsSidebar();
          if (window.MCFUnreadBadge) window.MCFUnreadBadge.refresh();
        }
        return;
      }
      appendRoomMessage(msg);
    });

    socket.on("roomMembers", members => renderRoomMembers(members));

    socket.on("roomInvited", ({ roomName }) => {
      alert(`You have been invited to the private room: ${roomName}`);
    });

    socket.on("typingRoom", ({ from, room }) => {
      const popup = $("roomChatPopup");
      if (!popup || String(popup.dataset.room) !== String(room)) return;
      const el = $("roomTyping");
      if (el) { el.textContent = `${from} is typing...`; el.style.display = "block"; }
    });

    socket.on("stopTypingRoom", ({ room }) => {
      const popup = $("roomChatPopup");
      if (!popup || String(popup.dataset.room) !== String(room)) return;
      const el = $("roomTyping");
      if (el) el.style.display = "none";
    });

    /* approvals -------------------------------------------------------- */
    // The shared approval popup (public/js/story-ui.js) offers Read / Approve /
    // Decline / Later and sends the member's real answer. This page used to
    // register a second handler for the same event, so one request produced two
    // popups, and the "deny" path never reached the server at all.
    socket.on("storyApprovalRequest", data => {
      if (!data || !data.storyId) return;

      if (window.StoryUI) {
        window.StoryUI.showApprovalPopup(data);
        return;
      }

      const { storyId, from, title } = data;
      const titleText = title ? `: "${title}"` : "";
      if (!confirm(`${from} wrote a story involving your messages${titleText}. Approve it?`)) return;
      postJSON("/api/story/approve", { storyId, username: (getSession() || {}).username })
        .catch(() => alert("Could not approve the story right now."));
    });

    // Published / declined / deleted notices keep the open lists honest.
    socket.on("storyStatusChanged", () => {
      const me = getSession();
      if (me) loadProfileStories(me.username);
    });

    socket.on("relationshipApprovalRequest", async ({ relationshipId, from, type }) => {
      if (!relationshipId) return;
      if (!confirm(`${from} wants to add a relationship: ${type}. Approve?`)) return;
      try {
        await postJSON("/api/relationship/approve", { relationshipId });
        alert("Relationship approved.");
      } catch (e) {
        alert("Could not approve the relationship right now.");
      }
    });
  }

  function socketLogin() {
    const token = getSessionToken();
    if (state.socket && token) state.socket.emit("login", { token });
  }

  function mergeIntoDirectory(users) {
    (users || []).forEach(u => {
      if (!u || !u.username) return;
      const idx = state.allUsers.findIndex(x => x.username === u.username);
      if (idx === -1) state.allUsers.push(u);
      else state.allUsers[idx] = Object.assign({}, state.allUsers[idx], u);
    });
  }

  /* ---------------------------------------------------------------------
     Auth: login / register / logout
     --------------------------------------------------------------------- */
  function setError(el, message) {
    if (!el) return;
    if (!message) {
      el.textContent = "";
      el.style.display = "none";
      return;
    }
    el.textContent = message;
    el.style.display = "block";
  }

  let loginRequestPending = false;

  async function handleLogin() {
    if (loginRequestPending) return;

    const errEl = $("loginError");
    setError(errEl, "");

    const username = ($("loginUser") && $("loginUser").value || "").trim();
    const password = ($("loginPass") && $("loginPass").value) || "";
    const submit = $("loginSubmit");

    if (!username || !password) {
      setError(errEl, "Enter username and password");
      return;
    }

    loginRequestPending = true;
    if (submit) submit.disabled = true;

    try {
      let response;
      try {
        response = await fetch("/api/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, password })
        });
      } catch (e) {
        console.error("Login request failed before receiving a response:", e);
        setError(errEl, "Network error. Check your connection and try again.");
        return;
      }

      let data;
      try {
        data = await response.json();
      } catch (e) {
        console.error("Login response could not be parsed:", e);
        setError(errEl, response.ok
          ? "The login service returned an unreadable response. Please reload and try again."
          : window.MCFAuthErrors.loginFailureMessage(response, null));
        return;
      }

      if (!response.ok || !data || !data.ok) {
        setError(errEl, window.MCFAuthErrors.loginFailureMessage(response, data));
        return;
      }
      if (!data.token || !data.user) {
        console.error("Login succeeded without the expected session token/user payload.");
        setError(errEl, "The login response was incomplete. Please reload and try again.");
        return;
      }

      try {
        setSessionToken(data.token);
        setSession(data.user);
      } catch (e) {
        console.warn("Session could not be saved to primary storage, continuing with session:", e);
      }

      // Authentication succeeded. A client-side startup exception should not
      // be reported as a failed network request.
      try {
        enterApp();
        hideId("modalLogin");
        const loginUser = $("loginUser");
        if (loginUser) loginUser.value = "";
        const loginPass = $("loginPass");
        if (loginPass) loginPass.value = "";
      } catch (e) {
        console.error("Login succeeded, but mobile app initialization failed:", e);
        setError(errEl, "Login succeeded, but the app could not finish loading. Please reload the page.");
      }
    } finally {
      loginRequestPending = false;
      if (submit) submit.disabled = false;
    }
  }

  async function handleRegister() {
    const errEl = $("regError");
    setError(errEl, "");

    const username = ($("regUser") && $("regUser").value || "").trim().toLowerCase();
    const email = ($("regEmail") && $("regEmail").value || "").trim().toLowerCase();
    const password = ($("regPass") && $("regPass").value) || "";
    const display = ($("regDisplay") && $("regDisplay").value || "").trim() || username;
    const age = Number(($("regAge") && $("regAge").value) || 0);
    // Fighter physique: height comes from the 3'5"–8'0" menu, weight is in lbs.
    const height = ($("regHeight") && $("regHeight").value) || "";
    const weight = ($("regWeight") && $("regWeight").value) || "";

    if (!username || !email || !password) {
      setError(errEl, "Username, email and password are required");
      return;
    }
    if (age && age < 13) {
      setError(errEl, "You must be at least 13 to register");
      return;
    }
    if (!isValidHeight(height)) {
      setError(errEl, "Select your height (3'5\" to 8'0\")");
      return;
    }
    if (!isValidWeight(weight)) {
      setError(errEl, "Enter your weight in lbs (60-700)");
      return;
    }

    const submitBtn = $("regSubmit");
    if (submitBtn) submitBtn.disabled = true;

    try {
      const avail = await postJSON("/api/check-availability", { username, email });
      if (!avail.ok) {
        const msgs = [];
        if (avail.conflict && avail.conflict.username) msgs.push("username taken");
        if (avail.conflict && avail.conflict.email) msgs.push("email in use");
        setError(errEl, msgs.join(", ") || "Username or email unavailable");
        return;
      }

      // upload the picked image if the user did not press "Upload Image"
      const fileInput = $("regImageFile");
      if (!registerImageUrl && fileInput && fileInput.files && fileInput.files[0]) {
        const status = $("uploadStatus");
        if (status) status.textContent = "Uploading image...";
        registerImageUrl = await uploadImage(fileInput.files[0]) || "";
        if (status) status.textContent = registerImageUrl ? "Uploaded" : "Upload failed";
      }

      const payload = {
        username,
        email,
        password,
        display,
        age: age || undefined,
        height: normalizeHeight(height),
        weight: normalizeWeight(weight) ?? undefined,

        info: ($("regInfo") && $("regInfo").value || "").trim(),
        color: ($("regColor") && $("regColor").value) || "",
        language: ($("regLanguage") && $("regLanguage").value) || "en",
        imageUrl: registerImageUrl || "",
        tags: tagSelection("regTags")
      };

      const data = await postJSON("/api/register", payload);

      if (!data.ok) {
        if (data.error === 'too_many_requests') {
          setError(errEl, window.MCFAuthErrors.rateLimitMessage(null, data, 'sign-up'));
        } else if (data.conflict) {
          const msgs = [];
          if (data.conflict.username) msgs.push("username taken");
          if (data.conflict.email) msgs.push("email in use");
          setError(errEl, msgs.join(", ") || "Registration failed");
        } else {
          setError(errEl, data.error || "Registration failed");
        }
        return;
      }

      registerImageUrl = "";
      hideId("modalRegister");
      alert("Account created. Please log in.");
      showId("modalLogin");
    } catch (e) {
      setError(errEl, "Network error during registration");
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  let registerImageUrl = "";

  function logout() {
    // End the session server-side, so the token stops working everywhere rather
    // than staying valid until it expires.
    try { authFetch("/api/logout", { method: "POST" }); } catch (e) {}
    if (state.socket && state.socket.connected) {
      try { state.socket.emit("logout"); } catch (e) {}
    }
    setSession(null);
    state.dmPartner = null;
    state.dmUnread = {};
    // Unread counts live in localStorage, which is per browser rather than per
    // account — clear them so the next sign-in does not inherit this one.
    saveUnreadMap({});
    hide($("mainUI"));
    hide($("chatPopup"));
    hide($("dmPopup"));
    if ($("dmSidebar") && !$("dmSidebar").closest("#dmPopup")) hide($("dmSidebar"));
    hide($("roomsSidebar"));
    hide($("roomChatPopup"));
    showAuthScreen();
  }

  /* ---------------------------------------------------------------------
     Public (arena) chat
     --------------------------------------------------------------------- */
  /* One controller for the arena feed, retired and rebuilt whenever the feed is
     reloaded from scratch. */
  let publicHistoryBack = null;

  async function loadPublicMessages() {
    const feed = $("publicFeed");
    if (!feed) return;
    try {
      if (!state.allUsers || !state.allUsers.length) {
        try {
          const resUsers = await getJSON("/api/allUsers");
          if (resUsers && resUsers.success && Array.isArray(resUsers.users)) {
            state.allUsers = resUsers.users;
          }
        } catch (err) {}
      }
      const data = await getJSON("/api/public-messages");
      if (!data.ok) return;
      feed.innerHTML = "";
      // An arrow, not the bare function: forEach would otherwise hand the loop
      // index to appendPublicMessage's new `before` argument.
      (data.messages || []).forEach(m => appendPublicMessage(m));
      attachPublicHistoryBack(feed, data);
    } catch (e) {
      // keep whatever is on screen
    }
  }

  /* Scrolling to the top of the arena walks back through the archive a page at
     a time instead of stopping at the newest 200 messages. */
  function attachPublicHistoryBack(feed, firstPage) {
    if (publicHistoryBack) {
      publicHistoryBack.destroy();
      publicHistoryBack = null;
    }
    if (!window.MCFScrollBack) return;

    publicHistoryBack = MCFScrollBack.create({
      scroller: feed,
      ui: {
        bar: $("publicHistoryBar"),
        button: $("btnPublicOlder"),
        status: $("publicHistoryStatus")
      },
      load: async before => {
        const params = new URLSearchParams({ limit: "100" });
        if (before) params.set("before", before);
        const page = await getJSON("/api/public-messages?" + params.toString());
        if (!page || !page.ok) throw new Error("history_failed");
        return page;
      },
      prepend: messages => {
        // One anchor captured up front keeps the older page chronological.
        const anchor = feed.firstChild;
        messages.forEach(m => appendPublicMessage(m, anchor));
      }
    });

    publicHistoryBack.reset({ oldest: firstPage.oldest, hasMore: firstPage.hasMore });
  }

  function appendPublicMessage(msg, before = null) {
    const feed = $("publicFeed");
    if (!feed || !msg) return;

    const s = getSession();
    const author = directoryUser(msg.from) || {};
    const isMe = !!(s && msg.from === s.username);
    const display = msg.display || author.display || msg.from || "";
    const avatarSource = msg.avatar || author.imageUrl
      ? { imageUrl: msg.avatar || author.imageUrl, display }
      : { imageUrl: author.imageUrl, display };

    const imageHtml = msg.imageUrl
      ? `<img src="${escapeHtml(mobileImgSrc(msg.imageUrl))}" class="chat-image" alt="attachment" style="max-width:220px;border-radius:8px;margin-top:6px;cursor:pointer">`
      : "";
    const clipHtml = mobileClipHtml(msg);

    const row = document.createElement("div");
    row.className = "message-row" + (isMe ? " me" : "");
    if (msg._id) row.dataset.id = String(msg._id);
    if (msg.generatedMedia) row.dataset.generatedMedia = "1";
    if (msg.time) row.dataset.time = String(new Date(msg.time).getTime());
    row.innerHTML = `
      <div class="message-avatar">${avatarHtml(avatarSource)}</div>
      <div class="message">
        <div class="message-meta" style="color:${escapeHtml(msg.color || author.color || "#7fd8ff")}">
          ${escapeHtml(display)}
          <span class="small muted">@${escapeHtml(msg.from || "")} • ${escapeHtml(timeLabel(msg.time))}</span>
        </div>
        ${msg.text ? `<div class="message-text">${escapeHtml(msg.text)}</div>` : ""}
        ${imageHtml}
        ${clipHtml}
      </div>
    `;
    const imgEl = row.querySelector(".chat-image");
    if (imgEl) imgEl.addEventListener("click", () => window.open(msg.imageUrl, "_blank"));
    bindMobileClipClicks(row);
    if (before) {
      // Scroll-back: slot an older message in above what is on screen and leave
      // the reader's position alone.
      feed.insertBefore(row, before);
    } else {
      feed.appendChild(row);
      scrollChatToBottom(feed);
    }
  }

  function dispatchPublicMessage(text, s) {
    const msg = {
      from: s.username,
      display: s.display || s.username,
      text,
      avatar: s.imageUrl || null,
      color: s.color || null,
      time: new Date().toISOString()
    };

    state.socket.emit("publicMessage", msg);
    appendPublicMessage(msg); // instant local echo
  }

  function sendPublicMessage() {
    const input = $("publicMessage");
    if (!input) return;

    const text = input.value.trim();
    if (!text) return;

    const s = getSession();
    if (!s) {
      alert("You must be logged in to send messages.");
      return;
    }

    if (!state.socket) {
      alert("Not connected to the arena. Please reload the page.");
      return;
    }

    // Slash commands (/move, /help, ...) intercept the text bar;
    // see slash-commands.js (powered by the Hp dice-match endpoints).
    if (window.SlashCommands && window.SlashCommands.tryHandle(text, {
      kind: "public",
      input,
      deliver: out => dispatchPublicMessage(out, s)
    })) {
      input.value = "";
      return;
    }

    dispatchPublicMessage(text, s);
    input.value = "";
  }

  function openArenaChat() {
    const s = getSession();
    if (!s) return;
    showId("chatPopup");
    socketLogin();          // re-announce presence (chat may have been closed before)
    loadPublicMessages();
    renderOnlineList();
  }

  function closeArenaChat() {
    const s = getSession();
    if (state.socket && s) {
      state.socket.emit("chatClosed", { username: s.username });
      state.onlineUsers = state.onlineUsers.filter(u => u.username !== s.username);
    }
    renderOnlineList();
    hideId("chatPopup");
  }

  /* ---------------------------------------------------------------------
     Online list
     --------------------------------------------------------------------- */
  function renderOnlineList() {
    const el = $("onlineList");
    if (!el) return;

    el.innerHTML = "";
    if (!state.onlineUsers.length) {
      el.innerHTML = '<div class="small muted">Nobody else is online.</div>';
      return;
    }

    state.onlineUsers.forEach(u => {
      const row = document.createElement("div");
      row.className = "user-row";
      row.innerHTML = `
        ${avatarHtml(u)}
        <div style="flex:1;min-width:0">
          <div class="ellipsis" style="font-weight:700">${escapeHtml(u.display || u.username)}</div>
          <div class="small muted ellipsis">@${escapeHtml(u.username)}</div>
        </div>
        <span class="status-dot online" title="online"></span>
      `;
      row.addEventListener("click", () => openProfile(u.username));
      el.appendChild(row);
    });
  }

  /* ---------------------------------------------------------------------
     Roster
     --------------------------------------------------------------------- */
  async function loadAllUsers() {
    try {
      const data = await getJSON(ROSTER_ENDPOINT);
      if (data && (data.success || data.ok) && Array.isArray(data.users)) {
        state.allUsers = data.users;
        mergeIntoDirectory(state.onlineUsers);
      }
    } catch (e) {
      // keep cache
    }
    renderRoster();
  }

  function filteredRoster() {
    const search = ($("rosterSearch") && $("rosterSearch").value) || "";
    const tagFilter = $("rosterTagFilter");
    const tag = tagFilter ? tagFilter.value : "";

    const users = [...state.allUsers].sort((a, b) => {
      const ta = a && a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b && b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return tb - ta;
    });

    // Names AND tags ("heel", "singlet", "vers") plus the exact-tag dropdown.
    // ProfileTags is the same filter the desktop roster uses.
    if (window.ProfileTags) {
      return window.ProfileTags.filterRoster(users, { query: search, tag });
    }

    const needle = search.trim().toLowerCase();
    if (!needle) return users;
    return users.filter(u =>
      String(u.username || "").toLowerCase().includes(needle) ||
      String(u.display || "").toLowerCase().includes(needle)
    );
  }

  /** Every catalogue tag, grouped by category, on the roster's dropdown. */
  function fillRosterTagFilter() {
    const select = $("rosterTagFilter");
    if (!select || !window.ProfileTags) return;

    if (!select.options.length) window.ProfileTags.fillTagFilter(select);

    const clear = $("rosterTagClear");
    if (clear) clear.style.display = select.value ? "" : "none";
  }

  function renderRoster() {
    const list = $("rosterList");
    if (!list) return;

    const filtered = filteredRoster();
    const totalPages = Math.max(1, Math.ceil(filtered.length / state.rosterPerPage));

    if (state.rosterPage < 1) state.rosterPage = 1;
    if (state.rosterPage > totalPages) state.rosterPage = totalPages;

    const start = (state.rosterPage - 1) * state.rosterPerPage;
    const pageItems = filtered.slice(start, start + state.rosterPerPage);

    list.innerHTML = "";

    if (!pageItems.length) {
      list.innerHTML = '<div class="small muted" style="padding:12px">No users found.</div>';
    }

    pageItems.forEach(u => {
      const row = document.createElement("div");
      row.className = "roster-user";
      row.dataset.username = u.username || "";
      row.innerHTML = `
        ${avatarHtml(u, 48)}
        <div style="flex:1;min-width:0">
          <div class="roster-name ellipsis">${escapeHtml(u.display || u.username)}</div>
          <div class="roster-username ellipsis">@${escapeHtml(u.username)}</div>
        </div>
        <div class="roster-actions">
          <button type="button" class="small-btn roster-msg-btn" data-user="${escapeHtml(u.username)}">Message</button>
          <button type="button" class="small-btn secondary roster-view-btn" data-user="${escapeHtml(u.username)}">View</button>
        </div>
      `;

      // The member's tags, one compact line — what the search above matches on.
      const summary = window.ProfileTags ? window.ProfileTags.tagSummary(u.tags, 3) : "";
      if (summary) {
        const tagLine = document.createElement("div");
        tagLine.className = "roster-tags small";
        tagLine.textContent = summary;
        row.appendChild(tagLine);
      }

      list.appendChild(row);
    });

    const label = $("rosterPageNumber");
    if (label) label.textContent = `Page ${state.rosterPage} / ${totalPages}`;

    const prev = $("rosterPrev");
    if (prev) prev.disabled = state.rosterPage <= 1;
    const next = $("rosterNext");
    if (next) next.disabled = state.rosterPage >= totalPages;
  }

  function bindRosterDelegation() {
    const list = $("rosterList");
    if (!list) return;

    list.addEventListener("click", e => {
      const btn = e.target.closest("button[data-user]");
      if (btn) {
        const username = btn.dataset.user;
        if (!username) return;
        if (btn.classList.contains("roster-msg-btn")) openDm(username);
        else openProfile(username);
        return;
      }

      const row = e.target.closest(".roster-user");
      if (row && row.dataset.username) openProfile(row.dataset.username);
    });
  }

  function openRoster() {
    showId("modalRoster");
    state.rosterPage = 1;
    const search = $("rosterSearch");
    if (search) search.value = "";
    fillRosterTagFilter();
    loadAllUsers();
  }

  /* ---------------------------------------------------------------------
     View profile
     --------------------------------------------------------------------- */
  async function openProfile(username) {
    if (!username) return;

    let user = directoryUser(username);
    if (!user) {
      await loadAllUsers();
      user = directoryUser(username);
    }
    if (!user) {
      alert("Profile not found.");
      return;
    }

    const modal = $("modalViewProfile");
    if (modal) modal.dataset.username = user.username;

    const set = (id, value) => { const el = $(id); if (el) el.textContent = value; };

    set("vpName", user.display || user.username);
    set("vpUsername", user.username);
    set("vpBio", user.info || "No bio yet.");
    set("vpWins", String(statOf(user, "wins")));
    set("vpLosses", String(statOf(user, "losses")));
    set("vpLang", user.language || "—");
    set("vpAge", user.age != null ? String(user.age) : "—");
    set("vpHeight", user.height || "—");
    set("vpWeight", user.weight != null && user.weight !== "" ? user.weight + " lbs" : "—");

    // Last time on: the presence feed is the live truth for "Online"; when the
    // member is gone, lastSeenAt (stamped by the server on every presence
    // transition and returned by /api/allUsers) becomes "Active 2h ago".
    const seenEl = $("vpLastSeen");
    if (seenEl) {
      const presence = { online: isOnline(user.username), lastSeenAt: user.lastSeenAt || null };
      // Marked as a presence slot so i18n.js re-translates it on language change.
      seenEl.dataset.mcfPresence = JSON.stringify(presence);
      let seenLabel = (window.MCFI18N && typeof window.MCFI18N.presenceLabel === "function")
        ? window.MCFI18N.presenceLabel(presence)
        : "";
      if (!seenLabel) {
        seenLabel = presence.online
          ? "Online"
          : (presence.lastSeenAt && window.MCF ? "Active " + window.MCF.agoLabel(presence.lastSeenAt) : "—");
      }
      seenEl.textContent = seenLabel;
    }

    // The federation they wrestle for, when they are in one. A member in none
    // keeps the row hidden instead of showing an empty field.
    const federationRow = $("vpFederationRow");
    if (federationRow) {
      const federationName = (window.MCF && typeof window.MCF.federationName === "function")
        ? window.MCF.federationName(user)
        : ((user.federation && user.federation.name) || "");
      const federationSlot = $("vpFederation");
      if (federationSlot) federationSlot.textContent = federationName;
      federationRow.style.display = federationName ? "" : "none";
    }

    const vpAvatar = $("vpAvatar");
    if (vpAvatar) vpAvatar.innerHTML = avatarHtml(user, 96);
    renderProfilePhotoGallery($("vpExtraPhotos"), user.extraPhotos);
    tagChips("vpTags", user.tags, "No tags yet");

    const colorBox = $("vpColorBox");
    if (colorBox) colorBox.style.background = user.color || "transparent";

    const me = getSession();
    const isSelf = !!(me && me.username === user.username);
    const dmBtn = $("vpDMButton");
    if (dmBtn) dmBtn.style.display = isSelf ? "none" : "";
    const blockBtn = $("vpBlockButton");
    if (blockBtn) blockBtn.style.display = isSelf ? "none" : "";
    const relSection = $("vpRelationshipSection");
    if (relSection) relSection.style.display = isSelf ? "none" : "";

    showId("modalViewProfile");

    loadProfileStories(user.username);
    loadProfileRelationships(user.username);
    loadProfileTimeline(user.username);
  }

  /* Story viewer popup ---------------------------------------------------
     public/js/story-ui.js owns the viewer (shared with the desktop client):
     light story markup, a scrollable body, Prev/Next between the stories in
     the list, permalink sharing and export.
  ---------------------------------------------------------------------- */
  function openStoryViewer(title, storyText, clipUrl, clipType) {
    if (window.StoryUI) return window.StoryUI.openViewer(title, storyText, clipUrl, clipType);
    alert(`${title || "Story"}\n\n${storyText || ""}`);
  }

  async function loadProfileStories(username) {
    const el = $("profileStories");
    if (!el) return;
    el.innerHTML = '<div class="small muted">Loading…</div>';

    try {
      const data = await getJSON("/api/story/list?username=" + encodeURIComponent(username));
      const stories = (data && data.stories) || [];
      el.innerHTML = "";

      if (!window.StoryUI) {
        el.innerHTML = stories.length
          ? stories.map(s => `<div class="small">${escapeHtml(s.title || "Untitled story")}</div>`).join("")
          : '<div class="small muted">No stories yet.</div>';
        return;
      }

      // Rows carry Read / Link, plus Edit and Delete for your own stories
      // (editing an approved story sends it back for approval).
      const me = getSession();
      window.StoryUI.setReadingList(stories);
      window.StoryUI.renderStoryList(el, stories, {
        username: me ? me.username : username,
        emptyText: "No stories yet.",
        onChange: () => loadProfileStories(username)
      });
    } catch (e) {
      el.innerHTML = '<div class="small muted">Could not load stories.</div>';
    }
  }

  async function loadProfileRelationships(username) {
    const el = $("profileRelationships");
    if (!el) return;
    el.innerHTML = '<div class="small muted">Loading…</div>';
    try {
      const data = await getJSON("/api/relationship/list?username=" + encodeURIComponent(username));
      const rels = (data && data.relationships) || [];
      if (!rels.length) {
        el.innerHTML = '<div class="small muted">No relationships yet.</div>';
        return;
      }
      el.innerHTML = rels.map(r => {
        const other = r.requester === username ? r.target : r.requester;
        return `<div class="timeline-item rel-${escapeHtml(r.type)}">
                  <div class="timeline-desc">${escapeHtml(r.type)} — @${escapeHtml(other)}</div>
                </div>`;
      }).join("");
    } catch (e) {
      el.innerHTML = '<div class="small muted">Could not load relationships.</div>';
    }
  }

  async function loadProfileTimeline(username) {
    const el = $("profileTimeline");
    if (!el) return;
    el.innerHTML = '<div class="small muted">Loading…</div>';
    try {
      const data = await getJSON("/api/relationship/timeline?username=" + encodeURIComponent(username));
      const timeline = (data && data.timeline) || [];
      if (!timeline.length) {
        el.innerHTML = '<div class="small muted">Nothing on the timeline yet.</div>';
        return;
      }
      el.innerHTML = timeline.map(t => `
        <div class="timeline-item rel-${escapeHtml(t.type)}">
          <div class="timeline-date">${escapeHtml(new Date(t.approvedAt).toLocaleDateString())}</div>
          <div class="timeline-desc">${escapeHtml(t.type)} with @${escapeHtml(t.with)}</div>
        </div>
      `).join("");
    } catch (e) {
      el.innerHTML = '<div class="small muted">Could not load the timeline.</div>';
    }
  }

  // Desktop-compatible pending-data loaders.  The mobile document does not
  // render dedicated pending sections, but keeping these functions and paths
  // aligned lets callers use the same API contract on either client.
  async function loadPendingStories(username) {
    const data = await getJSON("/api/story/pending?username=" + encodeURIComponent(username));
    return (data && data.stories) || [];
  }

  // Stories that were refused, so a caller can show the reason and offer a
  // revision the way the desktop profile does.
  async function loadDeclinedStories(username) {
    const data = await getJSON("/api/story/pending?username=" + encodeURIComponent(username));
    return (data && data.declined) || [];
  }

  async function resendStoryApproval(storyId) {
    return postJSON("/api/story/resend", { storyId });
  }

  async function loadPendingRelationships(username) {
    const data = await getJSON("/api/relationship/pending?username=" + encodeURIComponent(username));
    return (data && data.relationships) || [];
  }

  async function blockCurrentProfile() {
    const me = getSession();
    const modal = $("modalViewProfile");
    const target = modal && modal.dataset.username;
    if (!me) return alert("Please log in first.");
    if (!target) return;
    if (!confirm(`Block ${target}? They will no longer be able to DM you.`)) return;

    try {
      const data = await postJSON("/api/block-user", { username: me.username, target });
      if (!data.ok) return alert("Failed to block user.");
      alert(`${target} blocked.`);
      hideId("modalViewProfile");
    } catch (e) {
      alert("Network error while blocking user.");
    }
  }

  async function sendRelationshipRequest() {
    const me = getSession();
    const modal = $("modalViewProfile");
    const target = modal && modal.dataset.username;
    const select = $("vpRelationshipSelect");
    const type = select && select.value;

    if (!me) return alert("Please log in first.");
    if (!target || !type) return alert("Pick a relationship type first.");

    try {
      const data = await postJSON("/api/relationship/request", {
        requester: me.username, target, type
      });
      if (!data.ok) return alert("Could not send the request.");
      alert("Relationship request sent.");
      select.value = "";
    } catch (e) {
      alert("Network error while sending the request.");
    }
  }

  /* ---------------------------------------------------------------------
     Edit profile
     --------------------------------------------------------------------- */
  const MAX_EXTRA_PROFILE_PHOTOS = 10;
  const MAX_PROFILE_PHOTO_BYTES = 5 * 1024 * 1024;
  let editImageUrl = "";
  let editExtraPhotos = [];
  let editingProfileUsername = "";

  function setExtraPhotoStatus(message, isError = false) {
    const status = $("editExtraPhotosStatus");
    if (!status) return;
    status.textContent = message || "";
    status.classList.toggle("profile-photo-error", !!isError);
  }

  function applyExtraPhotos(photos) {
    editExtraPhotos = normalizeProfilePhotos(photos);
    const session = getSession();
    if (session && session.username === editingProfileUsername) {
      setSession(Object.assign({}, session, { extraPhotos: [...editExtraPhotos] }));
    }
    mergeIntoDirectory([{
      username: editingProfileUsername,
      extraPhotos: [...editExtraPhotos]
    }]);
  }

  function renderExtraPhotoEditor() {
    const preview = $("editExtraPhotosPreview");
    if (!preview) return;
    preview.replaceChildren();

    if (!editExtraPhotos.length) {
      const empty = document.createElement("div");
      empty.className = "small muted profile-photo-empty";
      empty.textContent = "No extra photos uploaded yet";
      preview.appendChild(empty);
      return;
    }

    editExtraPhotos.forEach((url, index) => {
      const tile = document.createElement("div");
      tile.className = "profile-photo-tile profile-photo-edit-tile";

      const image = document.createElement("img");
      image.src = mobileImgSrc(url);
      image.alt = `Extra profile photo ${index + 1}`;
      image.loading = "lazy";
      image.referrerPolicy = "no-referrer";

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "profile-photo-remove";
      remove.textContent = "×";
      remove.title = "Remove photo from profile";
      remove.setAttribute("aria-label", `Remove profile photo ${index + 1}`);
      remove.addEventListener("click", () => removeExtraProfilePhoto(url, remove));

      tile.append(image, remove);
      preview.appendChild(tile);
    });
  }

  async function refreshExtraProfilePhotos(username) {
    try {
      const data = await getJSON(`/api/profile/photos?username=${encodeURIComponent(username)}`);
      if (!data?.ok || editingProfileUsername !== username) return;
      applyExtraPhotos(data.extraPhotos);
      renderExtraPhotoEditor();
      setExtraPhotoStatus(`${editExtraPhotos.length} of ${MAX_EXTRA_PROFILE_PHOTOS} photos uploaded`);
    } catch (error) {
      console.error("Could not refresh profile photos", error);
    }
  }

  async function removeExtraProfilePhoto(photoUrl, button) {
    if (!editingProfileUsername || !photoUrl) return;
    button.disabled = true;
    setExtraPhotoStatus("Removing photo...");

    try {
      const response = await fetch("/api/profile/photos", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: editingProfileUsername, photoUrl })
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        button.disabled = false;
        setExtraPhotoStatus("The photo could not be removed.", true);
        return;
      }

      applyExtraPhotos(data.extraPhotos);
      renderExtraPhotoEditor();
      setExtraPhotoStatus("Photo removed from your profile.");
    } catch (error) {
      console.error("Profile photo removal error", error);
      button.disabled = false;
      setExtraPhotoStatus("The photo could not be removed.", true);
    }
  }

  function extraPhotoErrorMessage(data) {
    if (data?.error === "profile_photo_limit" || data?.error === "too_many_photos") {
      return `Profiles can have up to ${data.maxPhotos || MAX_EXTRA_PROFILE_PHOTOS} extra photos.`;
    }
    if (data?.error === "file_too_large") return "Each photo must be 5 MB or smaller.";
    if (data?.error === "invalid_file_type") return "Please select image files only.";
    if (data?.error === "no_imgbb_key") return "Photo uploads are not configured right now.";
    return "The photos could not be uploaded. Please try again.";
  }

  async function uploadExtraProfilePhotos() {
    const input = $("editExtraPhotosFile");
    const button = $("btnUploadExtraPhotos");
    const files = Array.from(input?.files || []);

    if (!editingProfileUsername) {
      setExtraPhotoStatus("Please log in before uploading photos.", true);
      return;
    }
    if (!files.length) {
      setExtraPhotoStatus("Select one or more photos first.", true);
      return;
    }
    if (files.some(file => !String(file.type || "").startsWith("image/"))) {
      setExtraPhotoStatus("Please select image files only.", true);
      return;
    }
    if (files.some(file => file.size > MAX_PROFILE_PHOTO_BYTES)) {
      setExtraPhotoStatus("Each photo must be 5 MB or smaller.", true);
      return;
    }

    const remainingSlots = MAX_EXTRA_PROFILE_PHOTOS - editExtraPhotos.length;
    if (files.length > remainingSlots) {
      setExtraPhotoStatus(
        `You can select ${remainingSlots} more photo${remainingSlots === 1 ? "" : "s"}.`,
        true
      );
      return;
    }

    const form = new FormData();
    form.append("username", editingProfileUsername);
    files.forEach(file => form.append("photos", file));
    button.disabled = true;
    input.disabled = true;
    setExtraPhotoStatus(`Uploading ${files.length} photo${files.length === 1 ? "" : "s"} to ImgBB...`);

    try {
      const response = await fetch("/api/profile/photos", { method: "POST", body: form });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        setExtraPhotoStatus(extraPhotoErrorMessage(data), true);
        return;
      }

      applyExtraPhotos(data.extraPhotos);
      renderExtraPhotoEditor();
      input.value = "";
      setExtraPhotoStatus(
        `${data.uploadedPhotos.length} photo${data.uploadedPhotos.length === 1 ? "" : "s"} uploaded and saved.`
      );
    } catch (error) {
      console.error("Extra profile photo upload error", error);
      setExtraPhotoStatus("The photos could not be uploaded. Please try again.", true);
    } finally {
      button.disabled = false;
      input.disabled = false;
    }
  }

  function openEditProfile() {
    const s = getSession();
    if (!s) return alert("Please log in first.");

    const user = directoryUser(s.username) || s;

    const setVal = (id, value) => { const el = $(id); if (el) el.value = value; };
    setVal("editDisplay", user.display || user.username);
    setVal("editAge", user.age || "");
    setVal("editInfo", user.info || "");
    setVal("editColor", user.color || "#38bdf8");
    setVal("editLanguage", user.language || "en");

    // Fighter physique: height menu (3'5"–8'0") + weight in lbs
    const heightSelect = $("editHeight");
    if (heightSelect) populateHeightSelect(heightSelect, user.height || "");
    setVal("editWeight", user.weight != null && user.weight !== "" ? user.weight : "");

    buildTagPicker("editTags", user.tags);

    editImageUrl = user.imageUrl || "";
    editingProfileUsername = user.username;
    editExtraPhotos = normalizeProfilePhotos(user.extraPhotos);

    const status = $("editUploadStatus");
    if (status) status.textContent = editImageUrl ? "Current main image kept" : "No main image uploaded";
    const extraInput = $("editExtraPhotosFile");
    if (extraInput) extraInput.value = "";
    setExtraPhotoStatus(`${editExtraPhotos.length} of ${MAX_EXTRA_PROFILE_PHOTOS} photos uploaded`);
    renderExtraPhotoEditor();
    refreshExtraProfilePhotos(user.username);

    setError($("editError"), "");
    showId("modalEditProfile");
  }

  async function saveProfile() {
    const s = getSession();
    if (!s) return;

    const errEl = $("editError");
    setError(errEl, "");

    const rawHeight = ($("editHeight") && $("editHeight").value) || "";
    const rawWeight = ($("editWeight") && $("editWeight").value) || "";

    if (rawHeight && !isValidHeight(rawHeight)) {
      setError(errEl, "Select a height between 3'5\" and 8'0\"");
      return;
    }
    if (rawWeight.trim() && !isValidWeight(rawWeight)) {
      setError(errEl, "Weight must be between 60 and 700 lbs");
      return;
    }

    const updates = {
      display: ($("editDisplay") && $("editDisplay").value || "").trim(),
      age: Number(($("editAge") && $("editAge").value) || 0) || undefined,
      height: normalizeHeight(rawHeight),
      weight: normalizeWeight(rawWeight) ?? null,
      info: ($("editInfo") && $("editInfo").value || "").trim(),
      color: ($("editColor") && $("editColor").value) || "",
      language: ($("editLanguage") && $("editLanguage").value) || "en",

      imageUrl: editImageUrl,
      tags: tagSelection("editTags")
    };

    try {
      const data = await postJSON("/api/update-profile", { username: s.username, updates });
      if (!data.ok) {
        setError(errEl, data.error || "Update failed");
        return;
      }
      setSession(data.user);
      mergeIntoDirectory([data.user]);
      hideId("modalEditProfile");
      enterApp();
    } catch (e) {
      setError(errEl, "Server error while saving your profile");
    }
  }

  /* ---------------------------------------------------------------------
     Direct messages
     --------------------------------------------------------------------- */

  /* Message ids already handled. This page keeps two socket.io connections
     open and both sit in the user's delivery room, so the same DM can arrive
     twice. Both DM handlers share this set: whichever sees a message first
     renders and counts it, the other one stays out of the way. */
  const seenDmIds = new Set();

  /* The two halves of this file track the open conversation separately
     (`state.dmPartner` for the DM sidebar, `currentDmPartner` for the roster),
     so a live message has to be checked against both or it gets badged as
     unread while the conversation is on screen. */
  function activeDmPartner() {
    const popup = document.getElementById("dmPopup");
    // .chat-popup is display:none in CSS, so an empty inline style means the
    // popup has never been opened — only an explicit value counts as on screen.
    const display = popup ? popup.style.display : "";
    if (display === "" || display === "none") return null;
    return state.dmPartner || currentDmPartner || null;
  }

  /* Count one unread DM in both counters this page renders from, so the badge
     cannot disagree with itself depending on which handler ran. */
  function bumpDmUnread(from) {
    if (!from) return;
    state.dmUnread[from] = (Number(state.dmUnread[from]) || 0) + 1;
    incrementUnread(from);
    renderDmBadge();
    updateDMBadge();
    updateDmSidebar();
  }

  /* Unread counters, persisted the same way the desktop client does it
     (mobile.html does not load utils.js, so these did not exist here: opening
     a DM threw before the popup was shown, and an incoming DM with no popup
     open threw before the badge could update). */
  const DM_UNREAD_KEY = "cw_dm_unread";

  function getUnreadMap() {
    try {
      return JSON.parse(safeMobileStorageGet(DM_UNREAD_KEY) || "{}");
    } catch (e) {
      return {};
    }
  }

  function saveUnreadMap(map) {
    try {
      safeMobileStorageSet(DM_UNREAD_KEY, JSON.stringify(map || {}));
    } catch (e) {
      // Private mode / quota — the in-memory counters still work.
    }
    if (window.MCFUnreadBadge) window.MCFUnreadBadge.refresh();
  }

  /* This client counts unread rooms in memory rather than in cw_room_unread,
     so hand the badge a source for them instead of a second storage key. */
  function roomUnreadTotal() {
    let n = 0;
    for (const roomId in state.roomUnread) n += Number(state.roomUnread[roomId]) || 0;
    return n;
  }

  function registerRoomUnreadSource() {
    if (window.MCFUnreadBadge && window.MCFUnreadBadge.addSource) {
      window.MCFUnreadBadge.addSource(roomUnreadTotal);
    }
  }

  registerRoomUnreadSource();
  window.addEventListener("load", registerRoomUnreadSource);

  function incrementUnread(fromUser) {
    if (!fromUser) return;
    const map = getUnreadMap();
    map[fromUser] = (Number(map[fromUser]) || 0) + 1;
    saveUnreadMap(map);
  }

  function clearUnread(user) {
    if (!user) return;
    const map = getUnreadMap();
    delete map[user];
    saveUnreadMap(map);
  }

  /* Tell the server a conversation is read so the counts it sends on the next
     connect match what this device already shows. */
  function markDmConversationRead(partner) {
    const s = getSession();
    if (!s || !partner || partner === s.username) return;
    const sock = state.socket || socket;
    if (!sock) return;
    try {
      sock.emit("dmRead", { username: s.username, partner });
    } catch (e) {
      // Not connected — the server keeps the marker it already has.
    }
  }

  /* Merge the server's unread counts into both counters on this page. Takes
     the larger of the two so a message already counted live is not doubled. */
  function applyServerUnread(counts) {
    if (!counts || typeof counts !== "object") return;
    const s = getSession();
    if (!s) return;

    const map = getUnreadMap();
    let changed = false;

    Object.keys(counts).forEach(from => {
      if (!from || from === s.username) return;
      const n = Number(counts[from]) || 0;
      if (n > (Number(state.dmUnread[from]) || 0)) {
        state.dmUnread[from] = n;
        changed = true;
      }
      if (n > (Number(map[from]) || 0)) {
        map[from] = n;
        changed = true;
      }
    });

    if (!changed) return;

    saveUnreadMap(map);
    renderDmBadge();
    updateDMBadge();
    updateDmSidebar();
  }

  function renderDmBadge() {
    const badge = $("dmBadge");
    if (!badge) return;
    const total = Object.values(state.dmUnread).reduce((a, b) => a + b, 0);
    if (total > 0) {
      badge.textContent = String(total);
      badge.style.display = "inline-block";
    } else {
      badge.style.display = "none";
    }
  }

  function syncMobileActiveDmItem(partner) {
    const list = $("dmSidebarList");
    if (!list) return;
    list.querySelectorAll(".dm-row, .dm-sidebar-item").forEach(el => {
      const isActive = !!partner && el.dataset.dmPartner === partner;
      el.classList.toggle("active", isActive);
      if (isActive) el.setAttribute("aria-current", "true");
      else el.removeAttribute("aria-current");
    });
  }

  function openDmHub() {
    const popup = $("dmPopup");
    if (!popup) return;
    const sidebar = $("dmSidebar");
    if (sidebar && sidebar.closest("#dmPopup")) sidebar.style.display = "";

    const activePartner = state.dmPartner || currentDmPartner || popup.dataset.partner || "";
    const empty = $("dmEmptyState");
    const title = $("dmTitle");

    if (!activePartner) {
      popup.classList.add("dm-no-partner");
      if (title) title.textContent = "Direct Messages";
      if (empty) empty.style.display = "flex";
    } else {
      popup.classList.remove("dm-no-partner");
      if (empty) empty.style.display = "none";
    }

    showId("dmPopup");
    updateDmSidebar();
    renderDmBadge();
    updateDMBadge();
  }

  async function updateDmSidebar() {
    const list = $("dmSidebarList");
    if (!list) return;

    const s = getSession();
    if (!s) {
      list.innerHTML = '<div class="small muted">Log in to see your DMs.</div>';
      return;
    }

    try {
      const data = await postJSON("/api/dm/partners", { username: s.username });
      const filter = (($("dmSearch") && $("dmSearch").value) || "").trim().toLowerCase();
      const rawPartners = (data.partners || []).filter(p => p && p !== s.username);
      const activePartner = state.dmPartner || currentDmPartner || null;
      if (activePartner && activePartner !== s.username && !rawPartners.includes(activePartner)) {
        rawPartners.unshift(activePartner);
      }
      const partners = rawPartners.filter(p => !filter || p.toLowerCase().includes(filter));

      list.innerHTML = "";
      if (!partners.length) {
        list.innerHTML = '<div class="small muted">No conversations yet. Open the roster to start one.</div>';
        return;
      }

      partners.forEach(other => {
        const item = document.createElement("div");
        item.className = "dm-row";
        item.dataset.dmPartner = other;
        if (activePartner === other) {
          item.classList.add("active");
          item.setAttribute("aria-current", "true");
        }
        const unread = state.dmUnread[other];
        const user = directoryUser(other) || { username: other, display: other };
        item.innerHTML = `
          <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1">
            ${avatarHtml(user, 32)}
            <div style="min-width:0">
              <div class="ellipsis" style="font-weight:700">${escapeHtml(user.display || other)}</div>
              <div class="ellipsis small muted">@${escapeHtml(other)}</div>
            </div>
          </div>
          ${unread ? `<span class="badge">${unread}</span>` : ""}
        `;
        item.addEventListener("click", () => openDm(other));
        list.appendChild(item);
      });
    } catch (e) {
      list.innerHTML = '<div class="small muted">Could not load conversations.</div>';
    }
  }

  async function openDm(username) {
    const s = getSession();
    if (!s) return alert("Please log in first.");
    if (username === s.username) return alert("You cannot message yourself.");

    state.dmPartner = username;
    currentDmPartner = username;
    delete state.dmUnread[username];
    clearUnread(username);
    markDmConversationRead(username);
    renderDmBadge();
    updateDMBadge();

    const popup = $("dmPopup");
    if (!popup) return;
    popup.dataset.partner = username;
    popup.classList.remove("dm-no-partner");

    const sidebar = $("dmSidebar");
    if (sidebar && sidebar.closest("#dmPopup")) sidebar.style.display = "";
    const empty = $("dmEmptyState");
    if (empty) empty.style.display = "none";
    syncMobileActiveDmItem(username);

    const title = $("dmTitle");
    if (title) title.textContent = "@" + username;

    const typing = $("dmTyping");
    if (typing) typing.style.display = "none";

    hideId("modalRoster");
    hideId("modalViewProfile");
    if (sidebar && !sidebar.closest("#dmPopup")) hideId("dmSidebar");
    hideId("roomsSidebar");
    showId("dmPopup");
    updateDmSidebar();

    const body = $("dmMessages");
    if (body) body.innerHTML = '<div class="small muted">Loading…</div>';

    try {
      // authFetch rather than postJSON: this route is members-only, and the
      // desktop/mobile wrappers reach the API from another origin where the
      // session cookie alone does not arrive.
      const data = await authFetch("/api/dm/history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ a: s.username, b: username })
      }).then(res => res.json());

      if (body) body.innerHTML = "";
      (data.messages || []).forEach(m => appendDmMessage(m));
      // The shared controller lives with this page's other DM history code, so
      // it is told how to find the partner and how *this* opener draws a row.
      attachDmHistoryBack(body, data, {
        partner: () => state.dmPartner,
        renderOlder: (messages, anchor) => messages.forEach(m => appendDmMessage(m, anchor))
      });
    } catch (e) {
      if (body) body.innerHTML = '<div class="small muted">Could not load this conversation.</div>';
    }
  }

  function closeDm() {
    state.dmPartner = null;
    currentDmPartner = null;
    const popup = $("dmPopup");
    if (popup) popup.dataset.partner = "";
    syncMobileActiveDmItem(null);
    destroyDmHistoryBack();
    hideId("dmPopup");
  }

  function appendDmMessage(msg, before = null) {
    const body = $("dmMessages");
    if (!body || !msg) return;

    const s = getSession();
    const isMe = !!(s && msg.from === s.username);

      // guard: SYSTEM messages should only appear in a DM window when relevant
      const currentPartner = body.dataset.partner || state.dmPartner || null;
      if (msg.from === "SYSTEM") {
        if (msg.to !== s.username) return;
        if (currentPartner !== "SYSTEM" && !(String(msg.text || "").includes(currentPartner))) return;
      }

      const author = directoryUser(msg.from) || { username: msg.from, display: msg.display || msg.from };

      const row = document.createElement("div");
      row.className = "message-row" + (isMe ? " me" : "") + ((msg.type === "storyApproval" || msg.type === "relationshipApproval" || msg.type === "matchApproval" || msg.type === "federationJoin") ? " system" : "");
      if (msg._id || msg.id) row.dataset.dmId = String(msg._id || msg.id);
      if (msg.generatedMedia) row.dataset.generatedMedia = "1";
      if (msg.time) row.dataset.dmTime = String(new Date(msg.time).getTime());

      let content = "";
      if (msg.type === "storyApproval") {
        const sid = escapeHtml(msg.storyId || msg._id || "");
      content = `
        <div class="system-msg">
          <div>${escapeHtml(msg.text || "")}</div>
            <button type="button" class="small-btn approveStoryBtn" data-id="${sid}">Approve</button>
            <button type="button" class="small-btn ghost declineStoryBtn" data-id="${sid}">Decline</button>
            <button type="button" class="small-btn ghost readStoryBtn" data-id="${sid}">Read</button>
        </div>
      `;
      } else if (msg.type === "relationshipApproval") {
        const rid = msg.relationshipId || msg._id || "";
        content = `
          <div class="system-msg">
            <div>${escapeHtml(msg.text || "")}</div>
            <button type="button" class="small-btn approveRelBtn" data-id="${escapeHtml(rid)}">Approve</button>
          </div>
        `;
      } else if (msg.type === "matchApproval") {
        const mid = escapeHtml(msg.matchId || msg._id || "");
        content = `
        <div class="system-msg">
          <div>${escapeHtml(msg.text || "")}</div>
            <button type="button" class="small-btn approveMatchBtn" data-id="${mid}">Approve</button>
            <button type="button" class="small-btn ghost declineMatchBtn" data-id="${mid}">Decline</button>
        </div>
      `;
      } else if (msg.type === "federationJoin") {
        const fedId = escapeHtml(msg.federationId || "");
        const applicant = escapeHtml(msg.applicant || msg.from || "");
        const canAnswer = msg.to === s.username && msg.from !== s.username &&
          !!(msg.federationId && (msg.applicant || msg.from));
        content = `
        <div class="system-msg">
          <div>${escapeHtml(msg.text || "")}</div>
          ${canAnswer ? `<div class="fedJoinActions">
            <button type="button" class="small-btn fedJoinApprove" data-fed-id="${fedId}" data-fed-user="${applicant}">Approve</button>
            <button type="button" class="small-btn ghost fedJoinReject" data-fed-id="${fedId}" data-fed-user="${applicant}">Reject</button>
          </div>` : ""}
        </div>
      `;
      } else if (msg.imageUrl) {
      content = `<img src="${escapeHtml(mobileImgSrc(msg.imageUrl))}" class="chat-image" alt="attachment">` + mobileClipHtml(msg);
    } else {
      content = `<div>${escapeHtml(msg.deleted ? "message deleted" : (msg.text || ""))}</div>` + mobileClipHtml(msg);
    }

    row.innerHTML = `
      <div class="message-avatar">${avatarHtml(author)}</div>
      <div class="message">
        <div class="message-meta">${escapeHtml(author.display || msg.from)}
          <span class="small muted">${escapeHtml(timeLabel(msg.time))}</span>
        </div>
        ${content}
      </div>
    `;
    bindMobileClipClicks(row);

    const relBtn = row.querySelector(".approveRelBtn");
    if (relBtn) {
      relBtn.addEventListener("click", async () => {
        const relationshipId = relBtn.dataset.id;
        if (!relationshipId) return;
        try {
          const res = await postJSON("/api/relationship/approve", { relationshipId });
          if (res && res.ok) {
            relBtn.parentElement.innerHTML = '<div class="tiny muted">Relationship approved</div>';
          } else {
            alert("Could not approve relationship.");
          }
        } catch (e) {
          alert("Could not approve relationship.");
        }
      });
    }

    const imgEl = row.querySelector(".chat-image");
    if (imgEl) {
      imgEl.style.cursor = "pointer";
      imgEl.addEventListener("click", () => window.open(msg.imageUrl, "_blank"));
    }

    if (before) {
      body.insertBefore(row, before);
    } else {
      body.appendChild(row);
      scrollChatToBottom(body);
    }
  }

  function sendDm() {
    const s = getSession();
    const input = $("dmInput");
    if (!s || !input || !state.dmPartner) return;

    const text = input.value.trim();
    if (!text) return;

    const payload = { from: s.username, to: state.dmPartner, text };

    if (state.socket) {
      // the server echoes the message back to the sender, so do not append here
      state.socket.emit("privateMessage", payload);
    } else {
      alert("Not connected to the arena. Please reload the page.");
      return;
    }

    input.value = "";
  }

  async function sendDmImage(file) {
    const s = getSession();
    if (!s || !state.dmPartner || !file) return;

    const url = await uploadImage(file);
    if (!url) return alert("Image upload failed.");

    if (state.socket) {
      state.socket.emit("privateMessage", { from: s.username, to: state.dmPartner, imageUrl: url });
    } else {
      alert("Not connected to the arena. Please reload the page.");
    }
  }

  async function clearDm() {
    const s = getSession();
    if (!s || !state.dmPartner) return;
    if (!confirm("Clear this conversation?")) return;

    try {
      await postJSON("/api/dm/clear", { a: s.username, b: state.dmPartner });
      const body = $("dmMessages");
      if (body) body.innerHTML = "";
      // Nothing is left to page back through.
      destroyDmHistoryBack();
    } catch (e) {
      alert("Could not clear this conversation.");
    }
  }

  /* ---------------------------------------------------------------------
     Story builder (opened from a DM)
     --------------------------------------------------------------------- */
  function openStoryPopup(partner, story) {
    const s = getSession();
    if (!s || !partner) return;

    if (window.StoryUI) {
      return window.StoryUI.openEditor({
        partner,
        username: s.username,
        story: story || null,
        onSaved: () => loadProfileStories(s.username),
        onDeleted: () => loadProfileStories(s.username)
      });
    }

    alert("The story editor is still loading — try again in a moment.");
  }

  /* ---------------------------------------------------------------------
     Rooms
     --------------------------------------------------------------------- */
  function openRoomsSidebar() {
    showId("roomsSidebar");
    renderRoomsSidebar();
  }

  function renderRoomsSidebar() {
    const list = $("roomsList");
    if (!list) return;

    const s = getSession();
    const sort = ($("roomSort") && $("roomSort").value) || "newest";

    let rooms = [...state.rooms].filter(r => {
      if (!r.private) return true;
      if (!s) return false;
      if (r.owner && r.owner.toLowerCase() === s.username.toLowerCase()) return true;
      return Array.isArray(r.invitedUsers) && r.invitedUsers.some(u => u && u.toLowerCase() === s.username.toLowerCase());
    });

    if (sort === "newest") rooms.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    if (sort === "oldest") rooms.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    if (sort === "az") rooms.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    if (sort === "za") rooms.sort((a, b) => String(b.name).localeCompare(String(a.name)));

    list.innerHTML = "";

    if (!rooms.length) {
      list.innerHTML = '<div class="small muted" style="padding:12px">No rooms yet. Create one below.</div>';
      return;
    }

    rooms.forEach(room => {
      const div = document.createElement("div");
      div.className = "room-item";
      const unread = state.roomUnread[room._id];
      div.innerHTML = `
        <span class="ellipsis">${room.private ? "🔒 " : ""}${escapeHtml(room.name)}</span>
        ${unread ? `<span class="badge">${unread}</span>` : ""}
      `;
      div.addEventListener("click", () => openRoomPopup(room._id, room.name));

      if (s && room.owner && room.owner.toLowerCase() === s.username.toLowerCase()) {
        const invite = document.createElement("button");
        invite.type = "button";
        invite.className = "small-btn secondary";
        invite.textContent = "Invite";
        invite.addEventListener("click", e => {
          e.stopPropagation();
          const username = prompt("Username to invite:");
          if (!username || !state.socket) return;
          state.socket.emit("inviteToRoom", { roomId: room._id, username: username.trim() });
        });
        div.appendChild(invite);
      }

      list.appendChild(div);
    });
  }

  function openRoomPopup(roomId, roomName) {
    const popup = $("roomChatPopup");
    if (!popup || !roomId) return;

    popup.dataset.room = roomId;
    delete state.roomUnread[roomId];
    renderRoomsSidebar();
    if (window.MCFUnreadBadge) window.MCFUnreadBadge.refresh();

    const title = $("roomChatTitle");
    if (title) title.textContent = roomName || "Room";

    const feed = $("roomFeed");
    if (feed) feed.innerHTML = "";

    const members = $("roomMembersList");
    if (members) members.innerHTML = "";

    const typing = $("roomTyping");
    if (typing) typing.style.display = "none";

    hideId("roomsSidebar");
    showId("roomChatPopup");

    if (state.socket) {
      state.socket.emit("joinRoom", { room: String(roomId) });
      setTimeout(() => {
        const current = $("roomChatPopup")?.dataset.room;
        if (String(current) !== String(roomId)) return;
        state.socket.emit("requestRoomMembers", { room: String(roomId) });
      }, 250);
    }
  }

  function closeRoomPopup() {
    const popup = $("roomChatPopup");
    const room = popup && popup.dataset.room;
    if (state.socket && room) state.socket.emit("leaveRoom", { room: String(room) });
    if (popup) popup.dataset.room = "";
    const members = $("roomMembersList");
    if (members) members.innerHTML = "";
    hideId("roomChatPopup");
  }

  function appendRoomMessage(msg) {
    const feed = $("roomFeed");
    if (!feed || !msg) return;

    // Join/leave system notices render as a centered muted line instead of a
    // chat bubble (no avatar, no author).
    if (msg.type === "system") {
      const div = document.createElement("div");
      div.className = "message-row room-system";
      div.innerHTML = `<div class="room-system-msg">${escapeHtml(msg.text || "")}</div>`;
      feed.appendChild(div);
      scrollChatToBottom(feed);
      return;
    }

    const s = getSession();
    const isMe = !!(s && msg.from === s.username);
    const author = directoryUser(msg.from) || { username: msg.from, display: msg.display || msg.from };
    const display = msg.display || author.display || msg.from || "";

    const clipHtml = mobileClipHtml(msg);
    const content = (msg.imageUrl
      ? `<img src="${escapeHtml(mobileImgSrc(msg.imageUrl))}" class="chat-image" alt="attachment">`
      : `<div>${escapeHtml(msg.text || "")}</div>`) + clipHtml;

    const div = document.createElement("div");
    div.className = "message-row" + (isMe ? " me" : "");
    if (msg._id) div.dataset.id = String(msg._id);
    if (msg.generatedMedia) div.dataset.generatedMedia = "1";
    if (msg.time) div.dataset.time = String(new Date(msg.time).getTime());
    div.innerHTML = `
      <div class="message-avatar">${avatarHtml(author)}</div>
      <div class="message">
        <div class="message-meta" style="color:${escapeHtml(author.color || "#7fd8ff")}">
          ${escapeHtml(display)}
          <span class="small muted">@${escapeHtml(msg.from || "")} • ${escapeHtml(timeLabel(msg.time))}</span>
        </div>
        ${content}
      </div>
    `;

    const imgEl = div.querySelector(".chat-image");
    if (imgEl) {
      imgEl.style.cursor = "pointer";
      imgEl.addEventListener("click", () => window.open(msg.imageUrl, "_blank"));
    }
    bindMobileClipClicks(div);

    feed.appendChild(div);
    scrollChatToBottom(feed);
  }

  function renderRoomMembers(members) {
    const list = $("roomMembersList");
    if (!list) return;

    list.innerHTML = "";
    (members || []).forEach(m => {
      const div = document.createElement("div");
      div.className = "room-member";
      div.innerHTML = `
        ${avatarHtml(m, 28)}
        <div style="flex:1;min-width:0">
          <div class="ellipsis small" style="font-weight:700">${escapeHtml(m.display || m.username)}</div>
        </div>
        <span class="status-dot ${m.online ? "online" : "offline"}"></span>
      `;
      list.appendChild(div);
    });
  }

  function emitRoomMessage(text, s, room) {
    state.socket.emit("roomMessage", {
      room,
      from: s.username,
      display: s.display || s.username,
      text,
      time: new Date().toISOString()
    });
  }

  function sendRoomMessage() {
    const s = getSession();
    const input = $("roomMessageInput");
    const popup = $("roomChatPopup");
    const room = popup && popup.dataset.room;

    if (!s || !input || !room || !state.socket) return;

    const text = input.value.trim();
    if (!text) return;

    // Slash commands (/create-game, /move, ...) intercept the text
    // bar; see slash-commands.js (powered by the Hp dice-match endpoints).
    if (window.SlashCommands && window.SlashCommands.tryHandle(text, {
      kind: "room",
      room,
      input,
      deliver: out => emitRoomMessage(out, s, room)
    })) {
      input.value = "";
      return;
    }

    emitRoomMessage(text, s, room);
    input.value = "";
  }

  async function sendRoomImage(file) {
    const s = getSession();
    const popup = $("roomChatPopup");
    const room = popup && popup.dataset.room;
    if (!s || !room || !file || !state.socket) return;

    const url = await uploadImage(file);
    if (!url) return alert("Image upload failed.");

    state.socket.emit("roomMessage", {
      room,
      from: s.username,
      display: s.display || s.username,
      imageUrl: url,
      time: new Date().toISOString()
    });
  }

  function createRoom() {
    if (!state.socket) return alert("Not connected.");
    const name = prompt("Room name:");
    if (!name || !name.trim()) return;
    const isPrivate = confirm("Make this a PRIVATE room?");
    state.socket.emit("createRoom", { name: name.trim(), private: isPrivate });
  }

  /* ---------------------------------------------------------------------
     Support report  (sent as a DM to the Administrator, like the desktop UI)
     --------------------------------------------------------------------- */
  async function submitSupportReport() {
    const me = getSession();
    if (!me) return alert("You must be logged in to submit a report.");

    const type = ($("srType") && $("srType").value) || "issue";
    const user = ($("srUser") && $("srUser").value || "").trim();
    const where = ($("srWhere") && $("srWhere").value || "").trim();
    const when = ($("srWhen") && $("srWhen").value) || "";
    const info = ($("srInfo") && $("srInfo").value || "").trim();

    if (!info) return alert("Please describe what happened.");

    const payload = {
      from: me.username,
      to: "Administrator",
      text: [
        "Support Report",
        `Type: ${type}`,
        `User: ${user || "N/A"}`,
        `Where: ${where || "N/A"}`,
        `When: ${when || "N/A"}`,
        `Info: ${info}`
      ].join("\n")
    };

    const btn = $("srSubmit");
    if (btn) btn.disabled = true;

    try {
      const data = await postJSON("/api/send-dm", payload);
      if (!data.ok) {
        alert("Failed to submit the report.");
        return;
      }
      alert("Report submitted. Thank you.");
      if ($("srInfo")) $("srInfo").value = "";
      if ($("srUser")) $("srUser").value = "";
      if ($("srWhere")) $("srWhere").value = "";
      hideId("supportPopup");
    } catch (e) {
      alert("Network error while submitting the report.");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  /* ---------------------------------------------------------------------
     Legal modals (TOS / Privacy are loaded from /legal/*.html on demand)
     --------------------------------------------------------------------- */
  async function openLegal(modalId, contentId, url) {
    showId(modalId);
    if (!url || state.legalLoaded[contentId]) return;

    const target = $(contentId);
    if (!target) return;

    target.innerHTML = '<p class="small muted">Loading…</p>';
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error("not_found");
      target.innerHTML = await res.text();
      state.legalLoaded[contentId] = true;
    } catch (e) {
      target.innerHTML = '<p class="small muted">This document could not be loaded right now.</p>';
    }
  }

  /* ---------------------------------------------------------------------
     Admin panel (requires x-admin-key = ADMIN_KEY)
     --------------------------------------------------------------------- */
  let adminUsers = [];
  let adminKey = null;

  /* The roles the Administrator account can hand out — mirrors roles.js on
     the server. The Administrator account itself sits outside the ladder:
     it is the one assigning roles, so its row shows a fixed badge. */
  const ADMIN_ROLE_OPTIONS = ["user", "moderator", "admin"];

  function adminRoleLabel(role) {
    const labels = { user: "Member", moderator: "Moderator", admin: "Admin" };
    return labels[String(role || "user").toLowerCase()] || "Member";
  }

  function isRootAdminAccount(username) {
    return String(username || "").trim().toLowerCase() === "administrator";
  }

  /* The Role cell: a picker for ordinary members, a fixed badge for the
     Administrator account (its role cannot be changed). */
  function adminRoleCellHtml(u) {
    if (isRootAdminAccount(u && u.username)) {
      return '<span class="role-badge role-administrator">Administrator</span>';
    }
    const role = String((u && u.role) || "user").toLowerCase();
    const options = ADMIN_ROLE_OPTIONS.map(id =>
      `<option value="${id}"${id === role ? " selected" : ""}>${adminRoleLabel(id)}</option>`
    ).join("");
    return `<select class="admin-role" aria-label="Role for ${escapeHtml((u && u.username) || "")}">${options}</select>`;
  }

  async function adminFetch(url, options = {}) {
    const headers = Object.assign(
      { Accept: "application/json", "x-admin-key": adminKey || "" },
      options.headers || {}
    );
    const res = await fetch(url, Object.assign({}, options, { headers }));
    const data = await res.json().catch(() => null);
    if (!data) throw new Error("bad_response");
    return data;
  }

  async function promptAdminKey() {
    if (adminKey) return true;
    const key = prompt("Enter admin password:");
    if (!key) return false;
    try {
      const data = await fetch("/api/admin/users", {
        headers: { "x-admin-key": key, Accept: "application/json" }
      }).then(r => r.json());
      if (!data.ok) {
        alert("Incorrect admin password.");
        return false;
      }
      adminKey = key;
      adminUsers = data.users || [];
      return true;
    } catch (e) {
      alert("Could not verify admin password.");
      return false;
    }
  }

  async function openAdminPanel() {
    const ok = await promptAdminKey();
    if (!ok) return;
    showId("modalAdmin");
    showAdminTab("users");
    renderAdminUsers();
  }

  async function loadAdminData() {
    const tbody = document.querySelector("#adminTable tbody");
    if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="small muted">Loading…</td></tr>';

    try {
      const data = await adminFetch("/api/admin/users");
      if (!data.ok) throw new Error("denied");
      adminUsers = data.users || [];
      renderAdminUsers();
    } catch (e) {
      if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="small muted">Could not load users.</td></tr>';
    }
  }

  function renderAdminUsers() {
    const tbody = document.querySelector("#adminTable tbody");
    if (!tbody) return;

    const filter = (($("adminSearch") && $("adminSearch").value) || "").trim().toLowerCase();
    const rows = adminUsers.filter(u =>
      !filter ||
      String(u.username || "").toLowerCase().includes(filter) ||
      String(u.email || "").toLowerCase().includes(filter)
    );

    tbody.innerHTML = "";

    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="small muted">No users found.</td></tr>';
      return;
    }

    rows.forEach(u => {
      const tr = document.createElement("tr");
      tr.dataset.username = u.username || "";
      tr.innerHTML = `
        <td>${escapeHtml(u.username)}</td>
        <td class="ellipsis">${escapeHtml(u.email || "")}</td>
        <td>${adminRoleCellHtml(u)}</td>
        <td>${u.online || isOnline(u.username) ? "yes" : "no"}</td>
        <td>${u.banned ? "yes" : "no"}</td>
        <td>
          <button type="button" class="small-btn admin-ban">${u.banned ? "Unban" : "Ban"}</button>
          <button type="button" class="small-btn admin-reset">Reset PW</button>
          <button type="button" class="small-btn admin-delete">Delete</button>
        </td>
      `;
      tbody.appendChild(tr);
    });
  }

  async function loadAdminAnalytics() {
    const box = $("statsSummary");
    const list = $("topIpsList");
    if (box) box.innerHTML = '<div class="small muted">Loading…</div>';

    try {
      const [stats, ips] = await Promise.all([
        adminFetch("/api/admin/stats"),
        adminFetch("/api/admin/top-ips")
      ]);

      if (box && stats.ok) {
        box.innerHTML = `
          <div>Total users: ${stats.totalUsers}</div>
          <div>Online users: ${stats.onlineUsers}</div>
          <div>Banned users: ${stats.bannedUsers}</div>
          <div>Total logs: ${stats.totalLogs}</div>
          <div>Last 24h: logins ${stats.last24h?.logins24h ?? 0}, fails ${stats.last24h?.fails24h ?? 0}, regs ${stats.last24h?.regs24h ?? 0}</div>
        `;
      }

      if (list && ips.ok) {
        list.innerHTML = "";
        (ips.ips || []).forEach(row => {
          const li = document.createElement("li");
          li.textContent = `${row._id || "unknown"} — ${row.count}`;
          list.appendChild(li);
        });
        if (!(ips.ips || []).length) {
          list.innerHTML = '<li class="small muted">No IP activity in the last 24h</li>';
        }
      }
    } catch (e) {
      if (box) box.innerHTML = '<div class="small muted">Could not load analytics.</div>';
    }
  }

  function showAdminTab(tab) {
    const usersView = $("adminUsersView");
    const analyticsView = $("adminAnalyticsView");
    if (usersView) usersView.style.display = tab === "users" ? "block" : "none";
    if (analyticsView) analyticsView.style.display = tab === "analytics" ? "block" : "none";
    if (tab === "users") renderAdminUsers();
    if (tab === "analytics") loadAdminAnalytics();
  }

  async function handleAdminAction(e) {
    const btn = e.target.closest("button");
    if (!btn) return;
    const row = btn.closest("tr");
    const username = row && row.dataset.username;
    if (!username || !adminKey) return;

    try {
      if (btn.classList.contains("admin-ban")) {
        const banned = btn.textContent.trim() === "Ban";
        await adminFetch("/api/admin/ban", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, banned })
        });
        await loadAdminData();
      } else if (btn.classList.contains("admin-reset")) {
        const newPassword = prompt("Enter new password:");
        if (!newPassword) return;
        const data = await adminFetch("/api/admin/reset-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, newPassword })
        });
        alert(data.ok ? "Password reset" : "Failed to reset password");
      } else if (btn.classList.contains("admin-delete")) {
        if (!confirm("Delete this user?")) return;
        await adminFetch("/api/admin/delete-user", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username })
        });
        await loadAdminData();
      }
    } catch (err) {
      alert("Admin action failed");
    }
  }

  /* ASSIGN / REVOKE ROLE
     The select in each member's row posts to /api/admin/set-role, which the
     server only honours for the signed-in Administrator account presenting
     the admin key — the same two credentials that opened this panel. */
  async function handleAdminRoleChange(e) {
    if (!e.target.classList || !e.target.classList.contains("admin-role")) return;
    const row = e.target.closest("tr");
    const username = row && row.dataset.username;
    if (!username) return;

    const key = adminKey || window.adminSessionKey;
    if (!key) return;

    const role = e.target.value;

    try {
      const res = await fetch("/api/admin/set-role", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-admin-key": key,
          Accept: "application/json"
        },
        body: JSON.stringify({ username, role })
      });
      const data = await res.json().catch(() => null);

      if (!data || !data.ok) {
        alert(!data
          ? "Failed to update role"
          : data.error === "cannot_modify_administrator"
            ? "The Administrator account cannot be re-roled."
            : `Failed to update role${data.error ? ` (${data.error})` : ""}`);
        await loadAdminData();
        return;
      }

      alert(`${username} is now ${adminRoleLabel(role)}.`);
      const entry = adminUsers.find(u => u.username === username);
      if (entry) entry.role = role;
    } catch (err) {
      alert("Failed to update role");
      await loadAdminData();
    }
  }

  /* ---------------------------------------------------------------------
     Bindings
     --------------------------------------------------------------------- */
  function bindEverything() {
    /* age gate */
    on($("confirmBtn"), "click", e => { e.preventDefault(); confirmAgeAndProceed(); });

    /* auth screen */
    on($("btnLogin"), "click", e => { e.preventDefault(); showId("modalLogin"); });
    on($("btnRegister"), "click", e => { e.preventDefault(); buildTagPicker("regTags"); showId("modalRegister"); });
    on($("btnDiscordLogin"), "click", e => {
      e.preventDefault();
      alert("Discord login is not available yet. Please use a username and password.");
    });

    /* login modal */
    on($("loginSubmit"), "click", e => { e.preventDefault(); handleLogin(); });
    on($("loginCancel"), "click", e => { e.preventDefault(); hideId("modalLogin"); });
    on($("loginPass"), "keydown", e => { if (e.key === "Enter") handleLogin(); });

    /* register modal */
    on($("regSubmit"), "click", e => { e.preventDefault(); handleRegister(); });
    on($("regCancel"), "click", e => { e.preventDefault(); hideId("modalRegister"); });
    on($("btnUploadImage"), "click", async e => {
      e.preventDefault();
      const input = $("regImageFile");
      const status = $("uploadStatus");
      const file = input && input.files && input.files[0];
      if (!file) { if (status) status.textContent = "Select a file first"; return; }
      if (status) status.textContent = "Uploading...";
      registerImageUrl = await uploadImage(file) || "";
      if (status) status.textContent = registerImageUrl ? "Uploaded" : "Upload failed";
    });

    /* main menu */
    on($("btnOpenChat"), "click", openArenaChat);
    on($("btnCloseChat"), "click", closeArenaChat);
    on($("btnMinimize"), "click", () => {
      const body = $("chatBody");
      if (!body) return;
      body.classList.toggle("collapsed");
    });
    on($("sendPublic"), "click", sendPublicMessage);
    on($("publicMessage"), "keydown", e => { if (e.key === "Enter") sendPublicMessage(); });

    on($("btnRoster"), "click", openRoster);
    on($("rosterClose"), "click", () => hideId("modalRoster"));
    on($("rosterSearch"), "input", debounce(() => { state.rosterPage = 1; renderRoster(); }, 200));
    on($("rosterTagFilter"), "change", () => {
      const clear = $("rosterTagClear");
      const select = $("rosterTagFilter");
      if (clear) clear.style.display = select && select.value ? "" : "none";
      state.rosterPage = 1;
      renderRoster();
    });
    on($("rosterTagClear"), "click", () => {
      const select = $("rosterTagFilter");
      if (select) select.value = "";
      const clear = $("rosterTagClear");
      if (clear) clear.style.display = "none";
      state.rosterPage = 1;
      renderRoster();
    });
    on($("rosterPrev"), "click", () => { state.rosterPage--; renderRoster(); });
    on($("rosterNext"), "click", () => { state.rosterPage++; renderRoster(); });
    bindRosterDelegation();

    /* DMs */
    on($("btnDMs"), "click", openDmHub);
    on($("closeDmSidebar"), "click", closeDm);
    on($("dmSearch"), "input", debounce(updateDmSidebar, 200));
    on($("dmCall"), "click", () => {
      const partner = state.dmPartner || $("dmPopup")?.dataset.partner;
      if (partner && typeof window.startAudioCall === "function") {
        window.startAudioCall(partner);
      }
    });
    on($("dmClose"), "click", closeDm);
    on($("dmSend"), "click", sendDm);
    on($("dmClear"), "click", clearDm);
    on($("dmStory"), "click", () => { if (state.dmPartner) openStoryPopup(state.dmPartner); });
    on($("dmImageBtn"), "click", () => { const i = $("dmImageInput"); if (i) i.click(); });
    on($("dmImageInput"), "change", e => {
      const file = e.target.files && e.target.files[0];
      if (file) sendDmImage(file);
      e.target.value = "";
    });
    on($("dmInput"), "keydown", e => { if (e.key === "Enter") sendDm(); });

    let dmTypingTimer;
    on($("dmInput"), "input", () => {
      const s = getSession();
      if (!s || !state.socket || !state.dmPartner) return;
      state.socket.emit("typingDM", { from: s.username, to: state.dmPartner });
      clearTimeout(dmTypingTimer);
      dmTypingTimer = setTimeout(() => {
        state.socket.emit("stopTypingDM", { from: s.username, to: state.dmPartner });
      }, 1200);
    });

    /* rooms */
    on($("btnRooms"), "click", openRoomsSidebar);
    on($("closeRoomsSidebar"), "click", () => hideId("roomsSidebar"));
    on($("roomSort"), "change", renderRoomsSidebar);
    on($("createRoomBtn"), "click", createRoom);
    on($("closeRoomChat"), "click", closeRoomPopup);
    on($("roomSendBtn"), "click", sendRoomMessage);
    on($("roomMessageInput"), "keydown", e => { if (e.key === "Enter") sendRoomMessage(); });
    on($("roomImageBtn"), "click", () => { const i = $("roomImageInput"); if (i) i.click(); });
    on($("roomImageInput"), "change", e => {
      const file = e.target.files && e.target.files[0];
      if (file) sendRoomImage(file);
      e.target.value = "";
    });

    let roomTypingTimer;
    on($("roomMessageInput"), "input", () => {
      const s = getSession();
      const popup = $("roomChatPopup");
      const room = popup && popup.dataset.room;
      if (!s || !room || !state.socket) return;
      state.socket.emit("typingRoom", { room, from: s.username });
      clearTimeout(roomTypingTimer);
      roomTypingTimer = setTimeout(() => {
        state.socket.emit("stopTypingRoom", { room, from: s.username });
      }, 1200);
    });

    /* profile */
    on($("btnEditProfile"), "click", openEditProfile);
    on($("editCancel"), "click", () => hideId("modalEditProfile"));
    on($("editSubmit"), "click", saveProfile);
    on($("btnEditUploadImage"), "click", async e => {
      e.preventDefault();
      const input = $("editImageFile");
      const status = $("editUploadStatus");
      const file = input && input.files && input.files[0];
      if (!file) { if (status) status.textContent = "Select a file first"; return; }
      if (status) status.textContent = "Uploading...";
      const url = await uploadImage(file);
      if (url) { editImageUrl = url; status.textContent = "Uploaded"; }
      else if (status) status.textContent = "Upload failed";
    });
    on($("btnUploadExtraPhotos"), "click", e => {
      e.preventDefault();
      uploadExtraProfilePhotos();
    });

    on($("btnMyProfile"), "click", () => {
      const s = getSession();
      if (s) openProfile(s.username);
    });
    on($("vpClose"), "click", () => hideId("modalViewProfile"));
    on($("vpDMButton"), "click", () => {
      const modal = $("modalViewProfile");
      if (modal && modal.dataset.username) openDm(modal.dataset.username);
    });
    on($("vpBlockButton"), "click", blockCurrentProfile);
    on($("vpRelationshipSend"), "click", sendRelationshipRequest);

    /* support */
    on($("openSupport"), "click", () => showId("supportPopup"));
    on($("closeSupport"), "click", () => hideId("supportPopup"));
    on($("srSubmit"), "click", e => { e.preventDefault(); submitSupportReport(); });
    on($("srType"), "change", () => {
      const section = $("srUserSection");
      if (section) section.style.display = $("srType").value === "user" ? "block" : "none";
    });

    /* legal */
    on($("btnTOS"), "click", () => openLegal("modalTOS", "tosContent", "/legal/tos.html"));
    on($("closeTOS"), "click", () => hideId("modalTOS"));
    on($("btnPrivacy"), "click", () => openLegal("modalPrivacy", "privacyContent", "/legal/privacy.html"));
    on($("closePrivacy"), "click", () => hideId("modalPrivacy"));
    on($("btnRules"), "click", () => openLegal("modalRules", "rulesContent", null));
    on($("closeRules"), "click", () => hideId("modalRules"));

    /* story popup */

    /* admin */
    on($("btnAdmin"), "click", openAdminPanel);
    on($("adminClose"), "click", () => hideId("modalAdmin"));
    on($("tabUsers"), "click", () => showAdminTab("users"));
    on($("tabAnalytics"), "click", () => showAdminTab("analytics"));
    on($("adminSearch"), "input", debounce(renderAdminUsers, 200));
    const adminTable = document.querySelector("#adminTable tbody");
    if (adminTable) {
      adminTable.addEventListener("click", handleAdminAction);
      adminTable.addEventListener("change", handleAdminRoleChange);
    }

    /* logout */
    on($("btnLogout"), "click", logout);

    /* tapping the dark backdrop closes a modal */
    document.querySelectorAll(".modal, .modal-overlay, .popup").forEach(modal => {
      modal.addEventListener("click", ev => { if (ev.target === modal) hide(modal); });
    });
  }

  /* ---------------------------------------------------------------------
     Startup
     --------------------------------------------------------------------- */
  let started = false;

  function start() {
    if (started) return;          // never bind the same handler twice
    started = true;

    ensureStartupVisibility();
    bindEverything();
    renderDmBadge();

    const srSection = $("srUserSection");
    if (srSection && $("srType")) {
      srSection.style.display = $("srType").value === "user" ? "block" : "none";
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();                      // script executed after the DOM was ready
  }

  window.addEventListener("beforeunload", () => {
    const s = getSession();
    // Mark offline but keep session so refresh stays signed in
    if (state.socket && s) {
      try { state.socket.emit("chatClosed", { username: s.username }); } catch (e) {}
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && getSession() && state.socket) socketLogin();
  });

  /* small debug surface */
  // Keep the public function names used by the desktop scripts available to
  // mobile callers.  Each alias uses mobile.html's existing elements and the
  // same API paths rather than duplicating a second implementation.
  Object.assign(window, {
    getSession,
    setSession,
    logout,
    openEditProfileModal: openEditProfile,
    openRosterModal: openRoster,
    openUserProfile: openProfile,
    openPrivateWindow: openDm,
    loadPublicMessages,
    sendPublicMessage,
    loadStories: loadProfileStories,
    loadPendingStories,
    loadRelationships: loadProfileRelationships,
    loadPendingRelationships,
    loadRelationshipTimeline: loadProfileTimeline,
    resendStoryApproval
  });

  window.__cw = {
    state,
    getSession,
    setSession,
    logout,
    openProfile,
    openDm,
    openRoster,
    loadAllUsers,
    loadPendingStories,
    loadPendingRelationships,
    resendStoryApproval
  };


/* ===================== utils-mobile.js (unique contributions) ===================== */
/* ============================================================
   utils-mobile.js — Mobile version of utils.js
   Adapted from ./public/js/utils.js for ./public/mobile.html

   ID conversions:
     Desktop ID              →  Mobile ID
     -------------------------------------------------------
     userProfileCard         →  meCard (meAvatar, meName, meHandle)
     logoutBtn (dynamic)     →  btnLogout (static in mobile.html)
     btnEditProfile (dynamic)→  btnEditProfile (static in mobile.html)
     selfProfileStories      →  (skipped — not in mobile)
     selfProfilePendingStories → (skipped — not in mobile)
     vpPendingRelationships  →  (skipped — not in mobile)
     vpRelationships         →  (skipped — not in mobile)
     vpTimeline              →  (skipped — not in mobile)

   All API paths, storage keys, and function names are preserved.
============================================================ */

// utils-mobile.js (top) — define $ only if not already defined
if (typeof window.$ === 'undefined') {
  window.$ = function(id) {
    return document.getElementById(id);
  };
}

// The sections concatenated below this point run at the top level, outside the
// app IIFE, so they reach the session helpers through window.
window.getSessionToken = getSessionToken;
window.setSessionToken = setSessionToken;
window.clearSessionToken = clearSessionToken;
window.authHeaders = authHeaders;
window.authFetch = authFetch;




/* ===================== socket-mobile.js (unique contributions) ===================== */
/* ============================================================
   socket-mobile.js — Mobile version of socket.js
   Adapted from ./public/js/socket.js for ./public/mobile.html

   ID conversions:
     None — all IDs used by socket.js are function references
     that are already compatible with mobile.html.

   However, the mobile session flow differs:
     - updateProfileCard → updates meCard (meAvatar, meName, meHandle)
     - updateUIForSession → handled by mobile.js enterApp()
============================================================ */

const socket = io({
  auth: (cb) => {
    const token = typeof getSessionToken === 'function' ? getSessionToken() : null;
    cb(token ? { token } : {});
  }
});

// Keep a single presence handler here; chat-mobile.js also listens and re-renders.
// Avoid duplicate relationship-approval popups (pm-mobile.js owns those handlers).

socket.on("connect", () => {
  const token = typeof getSessionToken === "function" ? getSessionToken() : null;
  if (token) socket.emit("login", { token });
});

socket.on("forceLogout", ({ reason } = {}) => {
  if (typeof clearSession === "function") clearSession();
  safeMobileStorageRemove("currentUser");

  // MOBILE: update mobile UI elements instead of desktop profile card
  if (window.updateUIForSession) updateUIForSession();
  if (window.updateProfileCard) updateProfileCard(null);

  // MOBILE: hide all open panels and show auth screen
  const mainUI = document.getElementById('mainUI');
  const chatPopup = document.getElementById('chatPopup');
  const dmPopup = document.getElementById('dmPopup');
  const dmSidebar = document.getElementById('dmSidebar');
  const roomsSidebar = document.getElementById('roomsSidebar');
  const roomChatPopup = document.getElementById('roomChatPopup');

  if (mainUI) mainUI.style.display = 'none';
  if (chatPopup) chatPopup.style.display = 'none';
  if (dmPopup) dmPopup.style.display = 'none';
  if (dmSidebar && !dmSidebar.closest('#dmPopup')) dmSidebar.style.display = 'none';
  if (roomsSidebar) roomsSidebar.style.display = 'none';
  if (roomChatPopup) roomChatPopup.style.display = 'none';

  // MOBILE: show auth screen
  const authScreen = document.getElementById('authScreen');
  if (authScreen) {
    authScreen.style.display = 'flex';
    authScreen.style.alignItems = 'center';
    authScreen.style.justifyContent = 'center';
  }

  if (reason === "banned") {
    alert("Your account has been banned.");
  }
});

/* The Administrator account changed this member's tier of trust: refresh the
   locally cached session record so the UI shows the new role without a
   re-login. The member list itself updates through the presence rebroadcast
   that accompanies the change. */
socket.on("roleUpdated", ({ role } = {}) => {
  const session = typeof getSession === "function" ? getSession() : null;
  if (!session) return;
  session.role = role;
  if (typeof setSession === "function") setSession(session);
});

// Re-export for modules that expect a global
window.socket = socket;
// Shared feature scripts (challenges, LFG, match record) open the room chat
// and DM windows through these.
window.openRoomPopup = openRoomPopup;
window.openPrivateWindow = openPrivateWindow;


/* ===================== auth-mobile.js bindings intentionally omitted ===================== */
/* bindEverything() above owns the login and cancel events. The old merged
   auth-mobile.js block registered a second login listener, so one tap sent two
   POST /api/login requests and could hit the shared auth rate limit. */


/* ===================== register-mobile.js (unique contributions) ===================== */
/* ============================================================
   register-mobile.js — Mobile version of register.js
   Adapted from ./public/js/register.js for ./public/mobile.html

   ID conversions:
     None — all IDs (btnRegister, modalRegister, regCancel,
     btnUploadImage, regImageFile, uploadStatus, regSubmit,
     regUser, regEmail, regPass, regDisplay, regAge, regWins,
     regLosses, regInfo, regColor, regLanguage, regError)
     exist in mobile.html.

   All API paths preserved.
============================================================ */

$('btnRegister').addEventListener('click', () => { buildTagPicker('regTags'); show($('modalRegister')); });
$('regCancel').addEventListener('click', () => hide($('modalRegister')));

let uploadedImageUrl = '';

async function checkAvailability(username, email){
  const params = new URLSearchParams();
  if(username) params.append('username', username);
  if(email) params.append('email', email);
const res = await fetch("/api/check-availability", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ username, email })
});
  return res.json();
}



$('btnUploadImage').addEventListener('click', async () => {
  const file = $('regImageFile').files[0];
  const status = $('uploadStatus');
  if(!file){ status.textContent = 'Select a file first'; return; }

  const form = new FormData();
  form.append('image', file);
  status.textContent = 'Uploading...';

  const resp = await fetch('/api/upload-image', { method:'POST', body:form });
  const data = await resp.json();

  if(data.ok){
  uploadedImageUrl = data.imageUrl;
  status.textContent = 'Uploaded';
} else {
    status.textContent = 'Upload failed';
  }
});

$('regSubmit').addEventListener('click', async () => {
  /* The canonical mobile registration flow (handleRegister, wired further up
     this file) already owns this button and validates/sends height + weight.
     Skip the legacy duplicate submission so the account is only created once. */
  if (typeof handleRegister === 'function') return;

  const username = $('regUser').value.trim().toLowerCase();
  const email = $('regEmail').value.trim().toLowerCase();
  const password = $('regPass').value;
  const display = $('regDisplay').value.trim() || username;
  const age = $('regAge').value;
  const wins = Number($('regWins').value || 0);
  const losses = Number($('regLosses').value || 0);
  const info = $('regInfo').value.trim();
  const color = $('regColor').value;
  const language = $('regLanguage').value;
  // Fighter physique: height comes from the 3'5"–8'0" menu, weight is in lbs.
  const height = $('regHeight') ? $('regHeight').value : '';
  const weight = $('regWeight') ? $('regWeight').value : '';
  const err = $('regError');

  err.style.display = 'none';

  if(!isValidHeight(height)){
    err.textContent = 'Select your height (3\'5" to 8\'0")';
    err.style.display = 'block';
    return;
  }

  if(!isValidWeight(weight)){
    err.textContent = 'Enter your weight in lbs (60-700)';
    err.style.display = 'block';
    return;
  }

  if(!username || !email || !password){
    err.textContent = 'Username, email, password required';
    err.style.display = 'block';
    return;
  }

  const avail = await checkAvailability(username, email);
  if(!avail.ok){
    const msgs = [];
    if(avail.conflict.username) msgs.push('username taken');
    if(avail.conflict.email) msgs.push('email in use');
    err.textContent = msgs.join(', ');
    err.style.display = 'block';
    return;
  }

  const payload = {
    username, email, password, display, age,
    height: normalizeHeight(height),
    weight: normalizeWeight(weight) ?? undefined,
    stats:{wins,losses},
    info, color, language,
    imageUrl: uploadedImageUrl,
    tags: tagSelection('regTags')
  };

  const resp = await fetch('/api/register', {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload)
  });

  const data = await resp.json();

  if(data.ok){
    hide($('modalRegister'));
    buildTagPicker('regTags');   // start the next registration from a clean slate
    // MOBILE: show login modal after registration
    show($('modalLogin'));
    alert('Account created. Please login.');
  } else {
    err.textContent = data.error || 'Registration failed';
    err.style.display = 'block';
  }
});


/* ===================== chat-mobile.js (unique contributions) ===================== */
/* ============================================================
   chat-mobile.js — Mobile version of chat.js
   Adapted from ./public/js/chat.js for ./public/mobile.html

   Retains the same paths, ids (where they match), and functions
   used by ./index.js.  Element IDs that differ in mobile.html
   are converted as follows:

     Desktop ID        →  Mobile ID
     -------------------------------------------
     rosterPage        →  rosterList
     quickRoster       →  (skipped — not in mobile)
     vpAvatar (.src)   →  vpAvatar (.innerHTML — div, not img)
     makeDraggable()   →  (skipped — not needed on mobile)
     minimize toggle   →  toggle collapsed class on chatBody
     dmSidebar .dm-list →  dmSidebarList (direct id)

   All API paths, socket events, and function names are preserved
   from the original chat.js so that index.js and other modules
   (pm.js, profile.js, etc.) work unchanged.
============================================================ */

/* ============================================================
   GLOBAL SAFE SELECTOR (works with utils.js)
============================================================ */
window.$ = window.$ || function(id) {
  return document.getElementById(id);
};
const REL_COLORS = {
  rival: "rel-rival",
  friend: "rel-friend",
  opponent: "rel-opponent",
  tagteam: "rel-tagteam",
  dating: "rel-dating",
  married: "rel-married",
  sibling: "rel-sibling",
  parent: "rel-parent",
  owner: "rel-owner"
};

/* ============================================================
   HELPERS
============================================================ */


/* ===================== pm-mobile.js (unique contributions) ===================== */
/* ============================================================
   pm-mobile.js — Mobile version of pm.js
   Adapted from ./public/js/pm.js for ./public/mobile.html

   ID conversions:
     Desktop (floating windows)    →  Mobile (full-screen popup)
     -------------------------------------------------------
     pmWindow_<user> (created)     →  dmPopup (existing)
     pmBody_<user> (created)       →  dmMessages (existing)
     pmInput_<user> (created)      →  dmInput (existing)
     pmSend_<user> (created)       →  dmSend (existing)
     pmImageBtn_<user> (created)   →  dmImageBtn (existing)
     pmImage_<user> (created)      →  dmImageInput (existing)
     pmTyping_<user> (created)     →  dmTyping (existing)
     .pm-close (created)           →  dmClose (existing)
     .pm-clear (created)           →  dmClear (existing)
     .pm-story (created)           →  dmStory (existing)
     dmSidebar .dm-list            →  dmSidebarList (direct id)

   All API paths, socket events, and function names are preserved.
============================================================ */

/* ============================================================
   SERVER-SYNCED DM SYSTEM (MongoDB + Translation + Images)
   — Mobile version using dmPopup full-screen overlay
============================================================ */

// Track the current DM partner
let currentDmPartner = null;

async function loadDMHistory(a, b, opts) {
  const payload = { a, b };
  // `before` is the oldest timestamp already on screen; the server answers with
  // the page immediately preceding it.
  if (opts && opts.before) payload.before = opts.before;
  if (opts && opts.limit) payload.limit = opts.limit;

  const res = await authFetch("/api/dm/history", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  const data = await res.json();
  return {
    messages: (data && data.messages) || [],
    oldest: data ? data.oldest : null,
    hasMore: !!(data && data.hasMore)
  };
}

/* ---------- DM SCROLL-BACK (shared) ----------
   Two openers fill #dmMessages on this page: the in-page openDm above, and the
   global openPrivateWindow below — which is the one window.openPrivateWindow
   ends up pointing at, because it is assigned last. Both hand their paging to
   this single controller, so one conversation never grows two listeners on the
   same feed (and never two requests for the same page). */
let dmHistoryBack = null;

function destroyDmHistoryBack() {
  if (dmHistoryBack) {
    dmHistoryBack.destroy();
    dmHistoryBack = null;
  }
}

/**
 * @param {HTMLElement} body        the #dmMessages element
 * @param {object} firstPage        the envelope the opener already fetched
 * @param {object} options
 * @param {function} options.partner     who the conversation is with, right now
 * @param {function} options.renderOlder (messages, anchor) — draw a page above
 */
function attachDmHistoryBack(body, firstPage, options) {
  destroyDmHistoryBack();
  if (!body || !options || !window.MCFScrollBack) return;

  dmHistoryBack = MCFScrollBack.create({
    scroller: body,
    ui: {
      bar: document.getElementById("dmHistoryBar"),
      button: document.getElementById("btnDmOlder"),
      status: document.getElementById("dmHistoryStatus")
    },
    load: async before => {
      const me = getSession();
      const partner = options.partner();
      if (!me || !partner) throw new Error("no_conversation");
      const page = await loadDMHistory(me.username, partner, { before, limit: 100 });
      if (!page || !page.messages) throw new Error("history_failed");
      return page;
    },
    prepend: messages => options.renderOlder(messages, body.firstChild)
  });

  dmHistoryBack.reset({ oldest: firstPage.oldest, hasMore: firstPage.hasMore });
}

/* ---------- Upload Image Using FormData (matches your server) ---------- */

async function uploadImageToServer(file) {
  const form = new FormData();
  form.append("image", file); // MUST be "image" to match multer.single('image')

  const res = await fetch("/api/upload-image", {
    method: "POST",
    body: form
  });

  return await res.json(); // { ok:true, imageUrl:"..." }
}

async function uploadDMImage(targetUsername, file) {
  const data = await uploadImageToServer(file);

  if (!data.ok) {
    alert("Image upload failed");
    return;
  }

  socket.emit("privateMessage", {
    from: getSession().username,
    to: targetUsername,
    imageUrl: data.imageUrl
  });
}

/* ---------- Open DM Window (MOBILE: uses dmPopup) ---------- */

function openPrivateWindow(targetUsername) {
  const s = getSession();
  if (!s) {
    alert("Please login");
    return;
  }
  if (targetUsername === s.username) {
    alert("You cannot message yourself");
    return;
  }

  // MOBILE: use the existing dmPopup full-screen overlay
  const popup = document.getElementById("dmPopup");
  const title = document.getElementById("dmTitle");
  const body = document.getElementById("dmMessages");
  const typing = document.getElementById("dmTyping");

  if (!popup || !body) return;

  // Set current partner
  state.dmPartner = targetUsername;
  currentDmPartner = targetUsername;
  popup.dataset.partner = targetUsername;
  popup.classList.remove("dm-no-partner");

  const sidebar = document.getElementById("dmSidebar");
  if (sidebar && sidebar.closest("#dmPopup")) sidebar.style.display = "";
  const empty = document.getElementById("dmEmptyState");
  if (empty) empty.style.display = "none";
  syncMobileActiveDmItem(targetUsername);

  // Set title
  if (title) title.textContent = "@" + targetUsername;

  // Hide typing indicator
  if (typing) typing.style.display = "none";

  // Clear unread
  clearUnread(targetUsername);
  delete state.dmUnread[targetUsername];
  markDmConversationRead(targetUsername);
  if (window.updateDMListSidebar) updateDMListSidebar();
  updateDmSidebar();
  updateDMBadge();
  renderDmBadge();

  // Show the popup
  popup.style.display = "flex";

  // Load history
  body.innerHTML = '<div class="small muted">Loading…</div>';

  loadDMHistory(s.username, targetUsername).then(page => {
    body.innerHTML = "";
    renderDMMessages(targetUsername, page.messages);
    attachDmHistoryBack(body, page, {
      partner: () => currentDmPartner,
      renderOlder: (messages, anchor) =>
        renderDMMessages(targetUsername, messages, { prepend: true, anchor })
    });
  });

  // Close the popups the DM may have been launched from so the conversation is
  // not hidden behind the profile card, roster or rooms list.
  ["modalRoster", "modalViewProfile", "roomsSidebar"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = "none";
  });
}

// Expose globally so chat-mobile.js / roster / profile can open DMs
window.openPrivateWindow = openPrivateWindow;

/* ---------- Send DM (MOBILE: uses dmInput / dmSend) ---------- */

function sendPM(targetUsername) {
  const s = getSession();
  if (!s) return;

  // MOBILE: use dmInput instead of pmInput_<user>
  const input = document.getElementById("dmInput");
  if (!input) return;

  const text = input.value.trim();
  if (!text) return;

  // Slash commands (/create-game, /move, ...) intercept the text
  // bar; see slash-commands.js (powered by the Hp dice-match endpoints).
  if (window.SlashCommands && window.SlashCommands.tryHandle(text, {
    kind: "dm",
    target: targetUsername,
    input,
    deliver: out => socket.emit("privateMessage", {
      from: s.username,
      to: targetUsername,
      text: out
    })
  })) {
    input.value = "";
    return;
  }

  const message = {
    from: s.username,
    to: targetUsername,
    text
  };

  socket.emit("privateMessage", message);
  input.value = "";
}

/* ---------- Render DM Messages (MOBILE: uses dmMessages) ---------- */

function renderDMMessages(targetUsername, messages, options) {
  const s = getSession();
  const body = document.getElementById("dmMessages");
  if (!body) return;

  const prepend = !!(options && options.prepend);

  // Preserve typing indicator
  const typingEl = document.getElementById("dmTyping");

  // A rebuild happens whenever a message arrives. Someone at the bottom follows
  // the conversation down; someone reading older history stays where they are.
  const prevHeight = body.scrollHeight;
  const prevTop = body.scrollTop;
  const stickToBottom = body.childElementCount === 0
    || (prevHeight - prevTop - body.clientHeight < 60);

  // Don't clear the whole body — just append or re-render
  if (!prepend) body.innerHTML = "";

  // One anchor, captured before anything is inserted, keeps a prepended page in
  // chronological order.
  const anchor = prepend ? (options.anchor || body.firstChild) : null;

  messages.forEach(m => {
    // Skip SYSTEM messages that aren't for this conversation partner
    if (m.from === "SYSTEM" && m.to !== s.username) return;

    const div = document.createElement("div");
    div.className = "message-row " + (m.from === s.username ? "me" : "");
    if (m._id || m.id) div.dataset.dmId = String(m._id || m.id);
    if (m.generatedMedia) div.dataset.generatedMedia = "1";
    if (m.time) div.dataset.dmTime = String(new Date(m.time).getTime());

    const avatarHtml = renderMessageAvatar
      ? renderMessageAvatar(m.from, m.display || m.from, m.imageUrl, 36)
      : `<div class="avatar-fallback" style="width:36px;height:36px">${(m.from || '?')[0].toUpperCase()}</div>`;

    let contentHtml = '';

    if (m.type === "storyApproval") {
      div.className = "message-row system";
      contentHtml = `
        <div class="system-msg">
          ${escapeHtml(m.text || "")}
          <button class="small-btn approveStoryBtn" data-id="${m.storyId || ""}">Approve</button>
          <button class="small-btn ghost declineStoryBtn" data-id="${m.storyId || ""}">Decline</button>
          <button class="small-btn ghost readStoryBtn" data-id="${m.storyId || ""}">Read</button>
        </div>
      `;
    } else if (m.type === "relationshipApproval") {
      div.className = "message-row system";
      contentHtml = `
        <div class="system-msg">
          ${escapeHtml(m.text || "")}
          <button class="small-btn approveRelBtn" data-rel-id="${m.relationshipId || ""}">Approve</button>
        </div>
      `;
    } else if (m.imageUrl) {
      contentHtml = `<img src="${mobileImgSrc(m.imageUrl)}" class="chat-image" style="max-width:220px;border-radius:8px;margin-top:6px;cursor:pointer" data-url="${m.imageUrl}">` + mobileClipHtml(m);
    } else {
      contentHtml = `<div>${escapeHtml(m.text || "")}</div>` + mobileClipHtml(m);
    }

    div.innerHTML = `
      <div class="message-avatar">${avatarHtml}</div>
      <div class="message">
        <div style="font-weight:700">${escapeHtml(m.from || "")}</div>
        ${contentHtml}
      </div>
    `;

    // Clickable images
    div.querySelectorAll('.chat-image').forEach(img => {
      img.addEventListener('click', () => window.open(img.dataset.url, '_blank'));
    });
    bindMobileClipClicks(div);

    if (anchor) body.insertBefore(div, anchor);
    else body.appendChild(div);
  });

  // Re-append typing indicator
  if (typingEl && !prepend) body.appendChild(typingEl);

  if (prepend) return; // the scroll-back controller holds the position instead
  if (stickToBottom) {
    scrollChatToBottom(body);
  } else {
    body.scrollTop = prevTop + (body.scrollHeight - prevHeight);
  }
}

/* ---------- Click handlers for approval buttons ---------- */

document.addEventListener("click", async (e) => {
  if (e.target.classList.contains("approveRelBtn")) {
    const relationshipId = e.target.dataset.relId;

    if (!relationshipId) {
      console.error("Missing relationshipId");
      return;
    }

    const res = await fetch("/api/relationship/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ relationshipId })
    });

    const data = await res.json();
    if (data.ok) {
      e.target.parentElement.innerHTML = `
        <div class="tiny">Relationship approved</div>
      `;
    }
  }
});

// Approve / decline / read from a system message in any conversation. All of
// it goes through the shared helpers, so the answer is attributed to the
// signed-in member and a refusal actually reaches the author.
document.addEventListener("click", async (e) => {
  const button = e.target.closest && e.target.closest("button");
  if (!button) return;

  const storyId = button.dataset.id;
  if (!storyId || !window.StoryUI) return;

  const me = getSession();
  const username = me && me.username;

  if (button.classList.contains("approveStoryBtn")) {
    button.disabled = true;
    if (await window.StoryUI.approveStory(storyId, username)) {
      button.parentElement.innerHTML = '<div class="tiny muted">Story approved</div>';
    } else {
      button.disabled = false;
    }
    return;
  }

  if (button.classList.contains("declineStoryBtn")) {
    button.disabled = true;
    if (await window.StoryUI.declineStory(storyId, username)) {
      button.parentElement.innerHTML = '<div class="tiny muted">Declined — the author can revise it</div>';
    } else {
      button.disabled = false;
    }
    return;
  }

  if (button.classList.contains("readStoryBtn")) {
    const story = await window.StoryUI.fetchStory(storyId, username);
    if (story) window.StoryUI.openViewer(story);
    else window.StoryUI.toast("Could not open that story", "error");
  }
});

// Approve / reject a federation join request from the owner's DMs.
document.addEventListener("click", async (e) => {
  const button = e.target.closest && e.target.closest("button");
  if (!button) return;
  if (!button.classList.contains("fedJoinApprove") && !button.classList.contains("fedJoinReject")) return;

  const federationId = button.dataset.fedId;
  const applicant = button.dataset.fedUser;
  if (!federationId || !applicant) return;

  const decision = button.classList.contains("fedJoinApprove") ? "approve" : "reject";
  button.disabled = true;

  const res = await fetch(
    `/api/federations/${encodeURIComponent(federationId)}/requests/` +
      `${encodeURIComponent(applicant)}/${decision}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }
  );
  const data = await res.json().catch(() => null);

  if (data && data.ok) {
    button.parentElement.innerHTML = decision === "approve"
      ? `<div class="tiny muted">@${escapeHtml(applicant)} is in — say hello.</div>`
      : `<div class="tiny muted">Request from @${escapeHtml(applicant)} rejected.</div>`;
  } else {
    button.disabled = false;
    button.textContent = data && data.error === "already_member" ? "Already in" : "Try again";
  }
});

/* ---------- Story Popup ---------- */


/* ============================================================
   RECEIVE DM FROM SERVER
============================================================ */

socket.on("privateMessage", pm => {
  const me = getSession();
  if (!me || !pm) return;

  // Same message, second socket: the handler in initSocket() already dealt
  // with it (or is about to).
  if (pm.id) {
    if (seenDmIds.has(pm.id)) return;
    seenDmIds.add(pm.id);
  }

  // Don't count our own echo as unread
  const other = pm.from === me.username ? pm.to : pm.from;
  if (!other || other === me.username) return;

  // MOBILE: if the dmPopup is open and showing this partner, append message
  const popup = document.getElementById("dmPopup");
  const body = document.getElementById("dmMessages");
  const isOpen = popup && popup.style.display !== "none" && activeDmPartner() === other;

  if (isOpen && body) {
    // Append the new message to the current view. This used to call
    // renderDMMessages(other, [pm]) first, which cleared the whole
    // conversation and left the incoming message on screen twice.
    appendSingleDMMessage(pm, me);
    scrollChatToBottom(body);
    markDmConversationRead(other);
  } else if (pm.from !== me.username) {
    bumpDmUnread(other);
  }
});

// Unread DMs the server counted while this device was disconnected.
socket.on("dmUnread", ({ counts } = {}) => applyServerUnread(counts));

/* ---------- Append a single DM message without clearing ---------- */
function appendSingleDMMessage(pm, me) {
  const body = document.getElementById("dmMessages");
  if (!body) return;

  const typingEl = document.getElementById("dmTyping");

  const div = document.createElement("div");
  div.className = "message-row " + (pm.from === me.username ? "me" : "");
  if (pm._id || pm.id) div.dataset.dmId = String(pm._id || pm.id);
  if (pm.generatedMedia) div.dataset.generatedMedia = "1";
  if (pm.time) div.dataset.dmTime = String(new Date(pm.time).getTime());

  const avatarHtml = typeof renderMessageAvatar === 'function'
    ? renderMessageAvatar(pm.from, pm.display || pm.from, pm.imageUrl, 36)
    : `<div class="avatar-fallback" style="width:36px;height:36px">${(pm.from || '?')[0].toUpperCase()}</div>`;

  let contentHtml = '';

  if (pm.type === "storyApproval") {
    div.className = "message-row system";
    contentHtml = `
      <div class="system-msg">
        ${escapeHtml(pm.text || "")}
        <button class="small-btn approveStoryBtn" data-id="${pm.storyId || ""}">Approve</button>
        <button class="small-btn ghost declineStoryBtn" data-id="${pm.storyId || ""}">Decline</button>
        <button class="small-btn ghost readStoryBtn" data-id="${pm.storyId || ""}">Read</button>
      </div>
    `;
  } else if (pm.type === "relationshipApproval") {
    div.className = "message-row system";
    contentHtml = `
      <div class="system-msg">
        ${escapeHtml(pm.text || "")}
        <button class="small-btn approveRelBtn" data-rel-id="${pm.relationshipId || ""}">Approve</button>
      </div>
    `;
  } else if (pm.imageUrl) {
    contentHtml = `<img src="${mobileImgSrc(pm.imageUrl)}" class="chat-image" style="max-width:220px;border-radius:8px;margin-top:6px;cursor:pointer" data-url="${pm.imageUrl}">` + mobileClipHtml(pm);
  } else {
    contentHtml = `<div>${escapeHtml(pm.text || "")}</div>` + mobileClipHtml(pm);
  }

  div.innerHTML = `
    <div class="message-avatar">${avatarHtml}</div>
    <div class="message">
      <div style="font-weight:700">${escapeHtml(pm.from || "")}</div>
      ${contentHtml}
    </div>
  `;

  bindMobileClipClicks(div);
  div.querySelectorAll('.chat-image').forEach(img => {
    img.addEventListener('click', () => window.open(img.dataset.url, '_blank'));
  });

  // Insert before typing indicator if present
  if (typingEl && typingEl.parentNode === body) {
    body.insertBefore(div, typingEl);
  } else {
    body.appendChild(div);
  }
}

function updateDMBadge() {
  const badge = document.getElementById("dmBadge");
  if (!badge) return;

  const map = typeof getUnreadMap === "function" ? getUnreadMap() : {};
  const total = Object.values(map).reduce((sum, n) => sum + (Number(n) || 0), 0);

  if (total > 0) {
    badge.textContent = total > 99 ? "99+" : String(total);
    badge.style.display = "inline-block";
  } else {
    badge.textContent = "";
    badge.style.display = "none";
  }
}

window.updateDMBadge = updateDMBadge;

// Refresh badge on load
document.addEventListener("DOMContentLoaded", updateDMBadge);

/* ---------- Typing Indicator Receive ---------- */

socket.on("typingDM", ({ from }) => {
  // MOBILE: only show if dmPopup is open and showing this partner
  if (currentDmPartner === from) {
    const el = document.getElementById("dmTyping");
    if (el) {
      el.textContent = `${from} is typing...`;
      el.style.display = "block";
    }
  }
});

socket.on("stopTypingDM", ({ from }) => {
  if (currentDmPartner === from) {
    const el = document.getElementById("dmTyping");
    if (el) el.style.display = "none";
  }
});

/* ============================================================
   DM SIDEBAR (MOBILE: uses dmSidebarList directly)
============================================================ */

/* DM sidebar logic consolidated to utils.js — orphan removed */

/* ============================================================
   DM POPUP BUTTON HANDLERS (MOBILE: static buttons in HTML)
============================================================ */

// Close DM popup
document.getElementById("dmClose")?.addEventListener("click", () => {
  const popup = document.getElementById("dmPopup");
  if (popup) {
    popup.style.display = "none";
    popup.dataset.partner = "";
  }
  currentDmPartner = null;
  if (typeof syncMobileActiveDmItem === "function") syncMobileActiveDmItem(null);
  destroyDmHistoryBack();
});

// Send DM
document.getElementById("dmSend")?.addEventListener("click", () => {
  if (currentDmPartner) sendPM(currentDmPartner);
});

// Enter key to send
document.getElementById("dmInput")?.addEventListener("keydown", e => {
  if (e.key === "Enter" && currentDmPartner) sendPM(currentDmPartner);
});

// DM typing indicator
let dmTypingTimer;
document.getElementById("dmInput")?.addEventListener("input", () => {
  const s = getSession();
  if (!s || !currentDmPartner) return;

  socket.emit("typingDM", { from: s.username, to: currentDmPartner });

  clearTimeout(dmTypingTimer);
  dmTypingTimer = setTimeout(() => {
    socket.emit("stopTypingDM", { from: s.username, to: currentDmPartner });
  }, 1200);
});

// Clear DM history
document.getElementById("dmClear")?.addEventListener("click", async () => {
  const s = getSession();
  if (!s || !currentDmPartner) return;
  if (!confirm("Clear this DM history?")) return;

  await fetch("/api/dm/clear", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ a: s.username, b: currentDmPartner })
  });

  clearUnread(currentDmPartner);
  delete state.dmUnread[currentDmPartner];
  markDmConversationRead(currentDmPartner);
  const body = document.getElementById("dmMessages");
  if (body) body.innerHTML = "";
  // Nothing is left to page back through.
  destroyDmHistoryBack();
  if (window.updateDMListSidebar) updateDMListSidebar();
});

// Call DM
document.getElementById("dmCall")?.addEventListener("click", () => {
  const partner = currentDmPartner || document.getElementById("dmPopup")?.dataset.partner;
  if (partner && typeof window.startAudioCall === "function") {
    window.startAudioCall(partner);
  }
});

// Story popup
document.getElementById("dmStory")?.addEventListener("click", () => {
  if (currentDmPartner) openStoryPopup(currentDmPartner);
});

// DM image upload
document.getElementById("dmImageBtn")?.addEventListener("click", () => {
  const input = document.getElementById("dmImageInput");
  if (input) input.click();
});

document.getElementById("dmImageInput")?.addEventListener("change", e => {
  const file = e.target.files[0];
  if (file && currentDmPartner) uploadDMImage(currentDmPartner, file);
  e.target.value = "";
});

/* ============================================================
   STORY / RELATIONSHIP APPROVAL POPUPS
============================================================ */

// Approve / decline notices are handled by the shared popup in
// public/js/story-ui.js (see the socket handlers above). This page used to
// register a second handler for the same event, so a single request produced
// two popups and the "Deny" button only closed the window without telling the
// server anything.

socket.on("relationshipApprovalRequest", data => {
  const { relationshipId, from, type } = data;

  const popup = document.createElement("div");
  popup.className = "modal";
  popup.innerHTML = `
    <div class="modal-box">
      <div class="modal-header">
        <h3>Relationship Request</h3>
      </div>
      <p>${from} wants to add: <strong>${type}</strong></p>
      <div class="modal-buttons">
        <button id="approveRelBtn" class="small-btn" type="button">Approve</button>
        <button id="denyRelBtn" class="ghost small-btn" type="button">Deny</button>
      </div>
    </div>
  `;
  document.body.appendChild(popup);

  document.getElementById("approveRelBtn").onclick = async () => {
    await fetch("/api/relationship/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ relationshipId })
    });
    popup.remove();
  };

  document.getElementById("denyRelBtn").onclick = () => popup.remove();
});


/* ===================== admin-mobile.js (unique contributions) ===================== */
/* ============================================================
   admin-mobile.js — Mobile version of admin.js
   Adapted from ./public/js/admin.js for ./public/mobile.html

   ID conversions:
     None — all IDs (adminTable, adminUsersView, adminAnalyticsView,
     modalAdmin, tabUsers, tabAnalytics, adminSearch, adminClose)
     exist in mobile.html.

   Note:
     - statsSummary and topIpsList don't exist in mobile.html
       (analytics section is disabled in mobile admin panel)
     - The analytics tab shows a placeholder message instead
============================================================ */

/* -----------------------------------------------------------
   ADMIN PANEL (CSP-SAFE VERSION — MOBILE)
----------------------------------------------------------- */

window.loadAdminPanel = async function loadAdminPanel() {
  try {
    const res = await fetch('/api/admin/users', {
      headers: { 'x-admin-key': window.adminSessionKey }
    });

    const data = await res.json();
    if (!data.ok) {
      alert('Admin access denied');
      return;
    }

    const tbody = document.querySelector('#adminTable tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    (data.users || []).forEach(u => {
      const row = document.createElement('tr');
      row.dataset.username = u.username;

      row.innerHTML = `
        <td>${escapeHtml(u.username || '')}</td>
        <td>${escapeHtml(u.email || '')}</td>
        <td>${adminRoleCellHtml(u)}</td>
        <td>${u.online ? '🟢' : '⚪'}</td>
        <td>${u.banned ? '🚫' : '✔'}</td>
        <td>
          <button class="small-btn admin-ban">${u.banned ? 'Unban' : 'Ban'}</button>
          <button class="small-btn admin-reset">Reset PW</button>
          <button class="small-btn admin-delete">Delete</button>
        </td>
      `;

      tbody.appendChild(row);
    });

    // Default to users tab
    showAdminTab('users');

    const modal = document.getElementById('modalAdmin');
    if (modal) {
      modal.style.display = 'flex';
      modal.style.alignItems = 'center';
      modal.style.justifyContent = 'center';
    }
  } catch (err) {
    console.error('loadAdminPanel error', err);
    alert('Failed to load admin panel');
  }
};


/* ===================== admin-auth-mobile.js (unique contributions) ===================== */
/* ============================================================
   admin-auth-mobile.js — Mobile version of admin-auth.js
   Adapted from ./public/js/admin-auth.js for ./public/mobile.html

   ID conversions:
     Desktop ID                →  Mobile ID
     -------------------------------------------------------
     btnAdmin                  →  (not in mobile — use prompt-based auth)
     modalAdminPassword        →  (not in mobile — use prompt() instead)
     adminPasswordCancel       →  (not in mobile)
     adminPasswordSubmit       →  (not in mobile)
     adminPasswordInput        →  (not in mobile)
     adminPasswordError        →  (not in mobile)

   Mobile uses prompt()-based admin auth instead of a modal,
   since mobile.html doesn't have a dedicated admin password modal.
   This matches the approach used by mobile.js's promptAdminKey().
============================================================ */

window.adminSessionKey = null;

/* Open Admin — Mobile uses prompt() instead of modalAdminPassword */
function openAdminAuth() {
  if (window.adminSessionKey) {
    if (window.loadAdminPanel) window.loadAdminPanel();
    return;
  }

  const input = prompt("Enter admin password:");
  if (!input) return;

  verifyAdminKey(input);
}

async function verifyAdminKey(input) {
  try {
    const resp = await fetch("/api/admin/users", {
      headers: { "x-admin-key": input }
    });

    const data = await resp.json();

    if (!data.ok) {
      alert("Incorrect admin password.");
      return;
    }

    window.adminSessionKey = input;

    if (window.loadAdminPanel) window.loadAdminPanel();
  } catch (err) {
    alert("Network error while verifying admin password.");
  }
}

// MOBILE: listen for clicks on any element that should open admin
// Since mobile.html doesn't have a dedicated #btnAdmin, we check
// for the admin panel trigger from mobile.js or other sources
document.addEventListener("click", (e) => {
  // Support both a dedicated btnAdmin and the mobile.js admin trigger
  if (e.target.id === "btnAdmin" || e.target.classList.contains("admin-trigger")) {
    e.preventDefault();
    openAdminAuth();
  }
});

// Expose for mobile.js to call directly
window.openAdminAuth = openAdminAuth;


/* ===================== analytics-mobile.js (unique contributions) ===================== */
/* ============================================================
   analytics-mobile.js — Mobile version of analytics.js
   Adapted from ./public/js/analytics.js for ./public/mobile.html

   ID conversions:
     Desktop ID        →  Mobile ID
     -------------------------------------------------------
     statsSummary      →  (not in mobile — analytics disabled)
     topIpsList        →  (not in mobile — analytics disabled)
     adminStatsSummary →  (not in mobile — analytics disabled)
     adminTopIps       →  (not in mobile — analytics disabled)

   Mobile admin panel shows a placeholder message:
   "Analytics are only available in the desktop admin panel."
   The loadAnalytics function is preserved as a no-op for
   API compatibility with index.js.
============================================================ */

window.loadAnalytics = async function loadAnalytics() {
  const usersView = document.getElementById('adminUsersView');
  const analyticsView = document.getElementById('adminAnalyticsView');
  if (usersView) usersView.style.display = 'none';
  if (analyticsView) analyticsView.style.display = 'block';

  // MOBILE: statsSummary and topIpsList don't exist in mobile.html
  // The analytics view in mobile.html shows a placeholder message:
  // "Analytics are only available in the desktop admin panel."
  // No data fetching is attempted since there's no DOM to render into.

  try {
    const [statsRes, ipsRes] = await Promise.all([
      fetch('/api/admin/stats', { headers: { 'x-admin-key': window.adminSessionKey } }),
      fetch('/api/admin/top-ips', { headers: { 'x-admin-key': window.adminSessionKey } })
    ]);

    const stats = await statsRes.json();
    const ips = await ipsRes.json();

    if (!stats.ok || !ips.ok) {
      console.error('Analytics error', stats, ips);
      return;
    }

    // Try to find statsSummary (desktop) or adminStatsSummary (fallback)
    const statsBox = document.getElementById('statsSummary') || document.getElementById('adminStatsSummary');
    if (statsBox) {
      statsBox.innerHTML = `
        <div>Total users: ${stats.totalUsers}</div>
        <div>Online users: ${stats.onlineUsers}</div>
        <div>Banned users: ${stats.bannedUsers}</div>
        <div>Total logs: ${stats.totalLogs}</div>
        <div>Last 24h: logins ${stats.last24h?.logins24h ?? 0}, fails ${stats.last24h?.fails24h ?? 0}, regs ${stats.last24h?.regs24h ?? 0}</div>
      `;
    }

    // Try to find topIpsList (desktop) or adminTopIps (fallback)
    const ipsList = document.getElementById('topIpsList') || document.getElementById('adminTopIps');
    if (ipsList) {
      if (ipsList.tagName === 'UL') {
        ipsList.innerHTML = '';
        (ips.ips || []).forEach(row => {
          const li = document.createElement('li');
          li.textContent = `${row._id || 'unknown'} — ${row.count}`;
          ipsList.appendChild(li);
        });
        if (!(ips.ips || []).length) {
          ipsList.innerHTML = '<li class="small muted">No IP activity in the last 24h</li>';
        }
      } else {
        const tbody = ipsList.querySelector('tbody');
        if (tbody) {
          tbody.innerHTML = '';
          (ips.ips || []).forEach(row => {
            const tr = document.createElement('tr');
            tr.innerHTML = `<td>${row._id || ''}</td><td>${row.count}</td>`;
            tbody.appendChild(tr);
          });
        }
      }
    }
  } catch (err) {
    console.error('loadAnalytics error', err);
  }
};


/* ===================== dm-toggle-mobile.js (unique contributions) ===================== */
/* ============================================================
   dm-toggle-mobile.js — Mobile version of dm-toggle.js
   Adapted from ./public/js/dm-toggle.js for ./public/mobile.html

   ID conversions:
     None — all IDs (btnDMs, dmSidebar, closeDmSidebar,
     btnRooms, roomsSidebar, closeRoomsSidebar) exist in mobile.html.

   All API paths and function names preserved.
============================================================ */

document.getElementById("btnDMs")?.addEventListener("click", () => {
  const popup = document.getElementById("dmPopup");
  const panel = document.getElementById("dmSidebar");
  if (popup && panel && popup.contains(panel)) {
    openDmHub();
    return;
  }
  if (!panel) return;
  panel.style.display = "flex";
  if (window.updateDMListSidebar) window.updateDMListSidebar();
  if (window.updateDMBadge) window.updateDMBadge();
});

document.getElementById("btnRooms")?.addEventListener("click", () => {
  const panel = document.getElementById("roomsSidebar");
  if (!panel) return;
  panel.style.display = "flex";
  if (typeof renderRoomsSidebar === "function") renderRoomsSidebar();
});

document.getElementById("closeDmSidebar")?.addEventListener("click", () => {
  const panel = document.getElementById("dmSidebar");
  if (panel) panel.style.display = "none";
});

document.getElementById("closeRoomsSidebar")?.addEventListener("click", () => {
  const panel = document.getElementById("roomsSidebar");
  if (panel) panel.style.display = "none";
});


/* ===================== profile-mobile.js (unique contributions) ===================== */
/* ============================================================
   profile-mobile.js — Mobile version of profile.js
   Adapted from ./public/js/profile.js for ./public/mobile.html

   ID conversions:
     None — all IDs (editDisplay, editAge, editInfo, editColor,
     editLanguage, editWins, editLosses, editImageFile,
     editUploadStatus, btnEditUploadImage, modalEditProfile,
     editCancel, editSubmit, editError) exist in mobile.html.

   Session flow differences:
     - After saving profile, update meCard (meAvatar, meName, meHandle)
       instead of desktop userProfileCard
============================================================ */

/* -----------------------------------------------------------
   PROFILE EDIT LOGIC
----------------------------------------------------------- */


/* Called by utils-mobile.js when user clicks Edit Profile */
window.openEditProfileModal = function(user) {
  if (!user) return;

  // Pre-fill modal fields
  buildTagPicker("editTags", user.tags);

  $("editDisplay").value = user.display || user.displayName || user.username;
  $("editAge").value = user.age || "";
  if ($("editDiscordId")) $("editDiscordId").value = user.discordId || "";
  $("editInfo").value = user.info || "";
  $("editColor").value = user.color || "#ffffff";
  $("editLanguage").value = user.language || "en";
  $("editWins").value = user.stats?.wins || 0;
  $("editLosses").value = user.stats?.losses || 0;

  // Fighter physique: height menu (3'5"–8'0") + weight in lbs
  const heightSelect = $("editHeight");
  if (heightSelect) populateHeightSelect(heightSelect, user.height || "");
  if ($("editWeight")) $("editWeight").value = user.weight != null && user.weight !== "" ? user.weight : "";

  editImageUrl = user.imageUrl || "";

  const status = $("editUploadStatus");
  if (status) status.textContent = editImageUrl ? "Current image kept" : "No image uploaded";

  show($("modalEditProfile"));
};

/* Cancel button */
$("editCancel").addEventListener("click", () => {
  hide($("modalEditProfile"));
});

/* Upload new profile image */
$("btnEditUploadImage").addEventListener("click", async () => {
  const file = $("editImageFile").files[0];
  const status = $("editUploadStatus");

  if (!file) {
    status.textContent = "Select a file first";
    return;
  }

  const form = new FormData();
  form.append("image", file);

  status.textContent = "Uploading...";

  try {
    const resp = await fetch("/api/upload-image", {
      method: "POST",
      body: form
    });

    const data = await resp.json();

    if (data.ok) {
      editImageUrl = data.imageUrl;
      status.textContent = "Uploaded";
    } else {
      status.textContent = "Upload failed";
    }
  } catch (e) {
    console.error("Upload error", e);
    status.textContent = "Upload error";
  }
});

/* Save profile changes */
$("editSubmit").addEventListener("click", async () => {
  /* The canonical mobile profile flow (saveProfile, wired further up this
     file) already owns this button. Skip the legacy duplicate save. */
  if (typeof saveProfile === 'function') return;

  const user = getSession();
  if (!user) return;

  const rawHeight = $("editHeight") ? $("editHeight").value : "";
  const rawWeight = $("editWeight") ? $("editWeight").value : "";

  if (rawHeight && !isValidHeight(rawHeight)) {
    $("editError").textContent = "Select a height between 3'5\" and 8'0\"";
    $("editError").style.display = "block";
    return;
  }
  if (rawWeight.trim() && !isValidWeight(rawWeight)) {
    $("editError").textContent = "Weight must be between 60 and 700 lbs";
    $("editError").style.display = "block";
    return;
  }

  const updates = {
    display: $("editDisplay").value.trim(),
    age: Number($("editAge").value),
    discordId: $("editDiscordId") ? $("editDiscordId").value.trim() : "",
    height: normalizeHeight(rawHeight),
    weight: normalizeWeight(rawWeight) ?? null,
    info: $("editInfo").value.trim(),
    color: $("editColor").value,
    language: $("editLanguage").value,
    stats: {
      wins: Number($("editWins").value),
      losses: Number($("editLosses").value)
    },
    imageUrl: editImageUrl,
    tags: tagSelection('editTags')
  };

  try {
    const resp = await fetch("/api/update-profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: user.username,
        updates
      })
    });

    const data = await resp.json();

    if (!data.ok) {
      $("editError").textContent = data.error || "Update failed";
      $("editError").style.display = "block";
      return;
    }

    // Update session + localStorage
    setSession(data.user);
    try {
      safeMobileStorageSet("currentUser", JSON.stringify(data.user));
    } catch (e) {}

    // MOBILE: update meCard instead of desktop userProfileCard
    if (window.updateProfileCard) updateProfileCard(data.user);

    hide($("modalEditProfile"));

  } catch (e) {
    console.error("Profile update error", e);
    $("editError").textContent = "Server error";
    $("editError").style.display = "block";
  }
});


/* ===================== landing-mobile.js (unique contributions) ===================== */
/* ============================================================
   landing-mobile.js — Mobile version of landing.js
   Adapted from ./public/js/landing.js for ./public/mobile.html

   ID conversions:
     None — all IDs (ageGate, introGif, confirmBtn) exist in mobile.html.

   Timing differences:
     - Desktop uses 8s GIF display; mobile uses faster fade (2.5s)
       matching mobile.css and mobile.js conventions
============================================================ */

document.addEventListener("DOMContentLoaded", () => {
  const gate = document.getElementById("ageGate");
  const gif = document.getElementById("introGif");
  const btn = document.getElementById("confirmBtn");

  if (!gate || !gif || !btn) return;

  btn.addEventListener("click", () => {
    gif.style.backgroundImage = "url('./images/intro.gif')";
    gif.style.display = "block";
    gif.style.opacity = "1";
    gate.style.transition = "opacity .4s";
    gate.style.opacity = "0";

    // MOBILE: faster fade than desktop (2.5s vs 8s)
    setTimeout(() => {
      gif.style.opacity = "0";
    }, 2500);

    setTimeout(() => {
      gate.style.display = "none";
      gif.style.display = "none";

      // MOBILE: show auth screen after age gate
      const authScreen = document.getElementById('authScreen');
      const session = typeof getSession === 'function' ? getSession() : null;

      if (session) {
        // Already logged in — show main UI
        const mainUI = document.getElementById('mainUI');
        if (mainUI) mainUI.style.display = 'block';
        if (window.updateUIForSession) updateUIForSession();
        if (window.updateProfileCard) updateProfileCard(session);
      } else if (authScreen) {
        authScreen.style.display = 'flex';
        authScreen.style.alignItems = 'center';
        authScreen.style.justifyContent = 'center';
      }
    }, 3200);
  });
});

["roomsSidebar"].forEach(id => {
  const popup = $(id);
  if (!popup) return;
  popup.addEventListener("click", e => {
    if (e.target === popup) hideId(id);
  });
});

document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if ($("dmPopup") && $("dmPopup").style.display !== "none") closeDm();
  hideId("roomsSidebar");
});


  /* ===================== END ORIGINAL mobile.js ===================== */
})();
