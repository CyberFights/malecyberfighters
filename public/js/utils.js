/* Use the shared direct-first image loader. If a browser blocks an ImgBB /
 * Discord image, image-proxy.js retries it once through the same-origin proxy.
 * Falls back to the raw URL if that helper has not loaded. */
function utilsImgSrc(value) {
  if (typeof window !== 'undefined' && typeof window.imgSrc === 'function') return window.imgSrc(value);
  return value == null ? '' : String(value);
}

// Keep chat panes at the newest message even when images/videos finish loading
// after the message was appended. A single scrollTop assignment happens too
// early for media-backed messages and leaves the view a few posts above the
// latest one. The second animation-frame pass handles layout after reflow.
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
window.scrollChatToBottom = scrollChatToBottom;

// Shared stacking order for floating desktop chat windows (#chatPopup,
// #roomChatPopup, and #dmSidebar.dm-combined-window). They all share the
// same base z-index level (50) and stay well below modal dialogs (9900+).
function bringChatPopupToFront(el) {
  if (!el || !el.style) return;
  if (window.matchMedia && window.matchMedia('(max-width: 768px)').matches) return;
  let next = (typeof window.__mcfChatZIndex === 'number' ? window.__mcfChatZIndex : 50) + 1;
  if (next >= 8500) {
    const peers = [
      document.getElementById('chatPopup'),
      document.getElementById('roomChatPopup'),
      document.getElementById('dmSidebar')
    ].filter(Boolean);
    peers.sort((a, b) => (parseInt(a.style.zIndex || '50', 10) || 50) - (parseInt(b.style.zIndex || '50', 10) || 50));
    next = 51;
    peers.forEach(peer => {
      if (peer !== el) peer.style.zIndex = String(next++);
    });
  }
  window.__mcfChatZIndex = next;
  el.style.zIndex = String(next);
}
window.bringChatPopupToFront = bringChatPopupToFront;

// Overwrite document.getElementById to handle duplicate IDs between mobile (#mainUI) and desktop (.container) layouts
(function() {
  const originalGetElementById = document.getElementById;
  document.getElementById = function(id) {
      if (!id && id !== 0) return originalGetElementById.call(document, id);
      const escapedId = String(id).replace(/"/g, '\\"');
      const elements = document.querySelectorAll('[id="' + escapedId + '"]');
      if (elements.length > 1) {
      // Find the currently active element as the primary target
      const getActiveElement = () => {
        const mainUI = originalGetElementById.call(document, 'mainUI');
        if (mainUI) {
          const isMobile = window.getComputedStyle(mainUI).display !== 'none';
          for (let el of elements) {
            const insideMainUI = mainUI.contains(el);
            if (isMobile && insideMainUI) return el;
            if (!isMobile && !insideMainUI) return el;
          }
        }
        return elements[0];
      };

      const primary = getActiveElement();

      return new Proxy(primary, {
        get(target, prop, receiver) {
          // 1. If adding event listeners, bind to ALL matching elements so both desktop & mobile work seamlessly
          if (prop === 'addEventListener') {
            return function(...args) {
              elements.forEach(el => el.addEventListener(...args));
            };
          }
          if (prop === 'removeEventListener') {
            return function(...args) {
              elements.forEach(el => el.removeEventListener(...args));
            };
          }

          const activeEl = getActiveElement();

          // 2. If accessing style, return a proxy to keep style properties in sync across all elements
          if (prop === 'style') {
            return new Proxy(activeEl.style, {
              set(styleTarget, styleProp, styleValue) {
                elements.forEach(el => {
                  el.style[styleProp] = styleValue;
                });
                return true;
              },
              get(styleTarget, styleProp) {
                return activeEl.style[styleProp];
              }
            });
          }

          // 3. If accessing classList, proxy common mutation methods so class changes sync across both
          if (prop === 'classList') {
            const classListMethods = ['add', 'remove', 'toggle', 'replace'];
            return new Proxy(activeEl.classList, {
              get(classListTarget, classListProp) {
                if (classListMethods.includes(classListProp)) {
                  return function(...args) {
                    elements.forEach(el => el.classList[classListProp](...args));
                  };
                }
                const val = Reflect.get(activeEl.classList, classListProp);
                if (typeof val === 'function') {
                  return val.bind(activeEl.classList);
                }
                return val;
              }
            });
          }

          // 4. If accessing dataset, sync dataset assignments
          if (prop === 'dataset') {
            return new Proxy(activeEl.dataset, {
              set(datasetTarget, datasetProp, datasetValue) {
                elements.forEach(el => {
                  el.dataset[datasetProp] = datasetValue;
                });
                return true;
              },
              get(datasetTarget, datasetProp) {
                return activeEl.dataset[datasetProp];
              }
            });
          }

          // Default fallback
          const value = Reflect.get(activeEl, prop);
          if (typeof value === 'function') {
            return value.bind(activeEl);
          }
          return value;
        },

        set(target, prop, value, receiver) {
          // Keep common values, states, and inline HTML in sync
          elements.forEach(el => {
            Reflect.set(el, prop, value);
          });
          return true;
        }
      });
    }
    return originalGetElementById.call(document, id);
  };
})();

// utils.js (top) — define $ only if not already defined
if (typeof window.$ === 'undefined') {
  window.$ = function(id) {
    return document.getElementById(id);
  };
}


function show(el){ if (!el) return; el.style.display = 'flex'; }
function hide(el){ if (!el) return; el.style.display = 'none'; }

function escapeHtml(s){
  s = s == null ? '' : String(s);
  return s.replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}

function normalizeProfilePhotos(photos) {
  if (!Array.isArray(photos)) return [];

  const safeUrls = photos.map(photo => {
    try {
      const url = new URL(String(photo || '').trim());
      const isImgBB = url.hostname === 'ibb.co' || url.hostname.endsWith('.ibb.co');
      return url.protocol === 'https:' && isImgBB ? url.href : '';
    } catch (_) {
      return '';
    }
  }).filter(Boolean);

  return [...new Set(safeUrls)];
}

/*
 * Extra profile photos open in an overlay on top of the profile, not in a
 * new browser window. Closing that overlay leaves the profile where it was.
 * The tile stays a real link so middle-click, modified clicks and the context
 * menu keep the browser's normal open-in-new-tab behaviour.
 */
const PROFILE_PHOTO_POPUP_ID = 'profilePhotoPopup';

function closeProfilePhotoPopup() {
  const host = document.getElementById(PROFILE_PHOTO_POPUP_ID);
  if (host) host.style.display = 'none';
}

function ensureProfilePhotoPopup() {
  let host = document.getElementById(PROFILE_PHOTO_POPUP_ID);
  if (host) return host;

  host = document.createElement('div');
  host.id = PROFILE_PHOTO_POPUP_ID;
  host.className = 'profile-photo-popup';
  host.setAttribute('role', 'dialog');
  host.setAttribute('aria-modal', 'true');
  host.setAttribute('aria-label', 'Profile photo');
  // Inline layout so the overlay is usable even before the stylesheet arrives.
  // Display stays under script control and is never forced by CSS.
  host.style.position = 'fixed';
  host.style.inset = '0';
  host.style.zIndex = '11000';
  host.style.boxSizing = 'border-box';
  host.style.alignItems = 'center';
  host.style.justifyContent = 'center';
  host.style.padding = '56px 16px 16px';
  host.style.background = 'rgba(1, 4, 14, 0.86)';
  host.style.display = 'none';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'profile-photo-popup-close';
  closeBtn.setAttribute('aria-label', 'Close photo');
  closeBtn.textContent = 'Close';
  closeBtn.style.position = 'absolute';
  closeBtn.style.top = 'max(12px, env(safe-area-inset-top, 0px))';
  closeBtn.style.right = 'max(12px, env(safe-area-inset-right, 0px))';
  closeBtn.style.zIndex = '2';
  closeBtn.style.width = 'auto';
  closeBtn.style.margin = '0';
  closeBtn.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    closeProfilePhotoPopup();
  });

  const frame = document.createElement('div');
  frame.className = 'profile-photo-popup-frame';

  const image = document.createElement('img');
  image.className = 'profile-photo-popup-image';
  image.alt = 'Profile photo';
  image.referrerPolicy = 'no-referrer';
  image.style.display = 'block';
  image.style.width = 'auto';
  image.style.height = 'auto';
  image.style.maxWidth = 'min(920px, 100%)';
  image.style.maxHeight = 'calc(var(--app-height, 100dvh) - 96px)';
  image.style.objectFit = 'contain';
  image.style.borderRadius = '12px';
  frame.appendChild(image);

  host.append(closeBtn, frame);
  host.addEventListener('click', event => {
    if (event.target === host) closeProfilePhotoPopup();
  });
  document.body.appendChild(host);
  return host;
}

function openProfilePhotoPopup(url) {
  const photo = String(url || '').trim();
  if (!photo) return null;

  const host = ensureProfilePhotoPopup();
  const image = host.querySelector('.profile-photo-popup-image');
  if (image) {
    image.src = utilsImgSrc(photo);
    image.alt = 'Profile photo';
  }
  // Above the profile modal (z-index 9999) so Close only dismisses the photo.
  host.style.zIndex = '11000';
  host.style.display = 'flex';
  const closeBtn = host.querySelector('.profile-photo-popup-close');
  if (closeBtn) {
    try { closeBtn.focus(); } catch (err) { /* focus is a nicety */ }
  }
  return host;
}

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  const host = document.getElementById(PROFILE_PHOTO_POPUP_ID);
  if (!host || host.style.display === 'none') return;
  event.preventDefault();
  event.stopPropagation();
  closeProfilePhotoPopup();
}, true);

function renderProfilePhotoGallery(container, photos, emptyText = 'No extra photos yet') {
  if (!container) return;
  container.replaceChildren();

  const urls = normalizeProfilePhotos(photos);
  if (!urls.length) {
    const empty = document.createElement('div');
    empty.className = 'small muted profile-photo-empty';
    empty.textContent = emptyText;
    container.appendChild(empty);
    return;
  }

  urls.forEach((url, index) => {
    const link = document.createElement('a');
    link.className = 'profile-photo-tile';
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', `Open profile photo ${index + 1}`);

    /* A plain click opens the photo over the profile. The tile stays a real
       link so middle-click, modified clicks and the context menu keep the
       browser's normal open-in-new-tab behaviour. */
    link.addEventListener('click', event => {
      if (event.defaultPrevented) return;
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      openProfilePhotoPopup(url);
    });

    const image = document.createElement('img');
    image.src = utilsImgSrc(url);
    image.alt = `Profile photo ${index + 1}`;
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';

    link.appendChild(image);
    container.appendChild(link);
  });
}

/*
 * Opening a DM should leave the user looking at the conversation, not at the
 * profile card or roster they launched it from. Those overlays sit at
 * z-index 9999 (above the DM window's 9500) and cover the whole screen on
 * mobile, so leaving them open makes it look like nothing happened.
 */
function closeUserBrowsingPopups() {
  const ids = ['modalViewProfile', 'modalRoster', 'roomsSidebar', 'profileCardPopup'];
  if (!document.getElementById('dmChatPane')) ids.push('dmSidebar');
  ids.forEach(id => {
    document.querySelectorAll(`[id="${id}"]`).forEach(el => {
      el.style.display = 'none';
    });
  });
}

window.closeUserBrowsingPopups = closeUserBrowsingPopups;

window.normalizeProfilePhotos = normalizeProfilePhotos;
window.renderProfilePhotoGallery = renderProfilePhotoGallery;
window.openProfilePhotoPopup = openProfilePhotoPopup;
window.closeProfilePhotoPopup = closeProfilePhotoPopup;

const STORAGE_SESSION = 'cw_session_v1';
const STORAGE_PUBLIC  = 'cw_public_v1';
const STORAGE_DM_PREFIX = 'cw_dm_';
const STORAGE_DM_UNREAD = 'cw_dm_unread';

/* SESSION ------------------------------------------------------------
   Two separate things live here, and only one of them is a credential.

   STORAGE_SESSION holds the member record the UI renders (display name,
   avatar, physique, stats). It is not trusted by the server for anything.

   STORAGE_TOKEN holds the opaque session token the server issued at login.
   That token — not the record above — is what says who is asking. It travels
   two ways: as an httpOnly cookie the browser attaches by itself, which is why
   ordinary same-origin fetch calls need no changes, and as a bearer header for
   the cases where the cookie does not reach the API (the desktop and mobile
   wrappers run on a different origin) and for the socket.io handshake, where
   JavaScript has to supply it explicitly.
-------------------------------------------------------------------- */
const _memoryStorage = {};

function safeStorageGet(key){
  try {
    if (typeof localStorage !== 'undefined') {
      const v = localStorage.getItem(key);
      if (v !== null && v !== undefined) return v;
    }
  } catch (e) {}
  try {
    if (typeof sessionStorage !== 'undefined') {
      const v = sessionStorage.getItem(key);
      if (v !== null && v !== undefined) return v;
    }
  } catch (e) {}
  return Object.prototype.hasOwnProperty.call(_memoryStorage, key) ? _memoryStorage[key] : null;
}

function safeStorageSet(key, value){
  const str = String(value);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, str);
    }
  } catch (e) {}
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(key, str);
    }
  } catch (e) {}
  _memoryStorage[key] = str;
}

function safeStorageRemove(key){
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch (e) {}
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(key);
    }
  } catch (e) {}
  delete _memoryStorage[key];
}

const STORAGE_TOKEN = 'cw_token_v1';

function setSessionToken(token){
  if (token) safeStorageSet(STORAGE_TOKEN, String(token));
  else safeStorageRemove(STORAGE_TOKEN);
}
function getSessionToken(){
  try { return safeStorageGet(STORAGE_TOKEN) || null; } catch(e){ return null; }
}
function clearSessionToken(){ safeStorageRemove(STORAGE_TOKEN); }

/**
 * Headers that carry the session on a request the cookie cannot cover. Safe to
 * spread into any fetch: when there is no token it adds nothing.
 */
function authHeaders(extra){
  const token = getSessionToken();
  const headers = Object.assign({}, extra);
  if (token) headers['Authorization'] = 'Bearer ' + token;
  return headers;
}

/** A fetch that always carries the session, cookie or bearer. */
function authFetch(url, options){
  const opts = Object.assign({}, options);
  opts.credentials = opts.credentials || 'same-origin';
  opts.headers = authHeaders(opts.headers);
  return fetch(url, opts);
}

/* Signing in or out is worth announcing: controls that only make sense for a
   member — notifications, install — listen for this instead of polling. */
function announceSession(user){
  try {
    document.dispatchEvent(new CustomEvent('mcf:session', {
      detail: { username: (user && user.username) ? user.username : null }
    }));
  } catch (e) { /* a WebView without CustomEvent simply gets no announcement */ }
}

function setSession(user){
  if (user) safeStorageSet(STORAGE_SESSION, JSON.stringify(user));
  else safeStorageRemove(STORAGE_SESSION);
  announceSession(user);
}
function getSession(){
  try {
    const raw = safeStorageGet(STORAGE_SESSION);
    return raw ? JSON.parse(raw) : null;
  } catch(e){
    return null;
  }
}
function clearSession(){
  safeStorageRemove(STORAGE_SESSION);
  // The token goes with it: keeping one without the other would leave a
  // browser that looks signed out but can still act as that member.
  clearSessionToken();
  announceSession(null);
}

window.safeStorageGet = safeStorageGet;
window.safeStorageSet = safeStorageSet;
window.safeStorageRemove = safeStorageRemove;
window.setSessionToken = setSessionToken;
window.getSessionToken = getSessionToken;
window.clearSessionToken = clearSessionToken;
window.setSession = setSession;
window.getSession = getSession;
window.clearSession = clearSession;
window.authHeaders = authHeaders;
window.authFetch = authFetch;

function isAdministratorUser(user){
  return !!user && String(user.username || '').trim() === 'Administrator';
}

/* Role display — mirrors roles.js on the server. Every account registers as
   `user`; the Administrator account can promote members to `moderator` or
   `admin` through the admin panel. */
function userRoleName(user){
  const labels = { user: 'Member', moderator: 'Moderator', admin: 'Admin' };
  return labels[String((user && user.role) || 'user').toLowerCase()] || 'Member';
}
window.userRoleName = userRoleName;

/* Staff = anyone carrying a moderation tier: the root Administrator account,
   or a member holding the `admin` or `moderator` role. */
function isStaffUser(user){
  if (!user) return false;
  const role = String(user.role || '').toLowerCase();
  return isAdministratorUser(user) || role === 'admin' || role === 'moderator';
}
window.isStaffUser = isStaffUser;

function updateAdminButtonVisibility(user = getSession()){
  const isAdmin = isAdministratorUser(user);
  document.querySelectorAll('[id="btnAdmin"]').forEach(btn => {
    btn.hidden = !isAdmin;
  });
  if (!isAdmin && typeof window !== 'undefined') window.adminSessionKey = null;
}

window.updateAdminButtonVisibility = updateAdminButtonVisibility;

function updateAccountSettingsButtonVisibility(user = getSession()){
  const visible = !!user;
  document.querySelectorAll('[id="btnAccountSettings"]').forEach(btn => {
    btn.style.display = visible ? '' : 'none';
    btn.hidden = !visible;
  });
}
window.updateAccountSettingsButtonVisibility = updateAccountSettingsButtonVisibility;

/* PUBLIC CHAT -------------------------------------------------------- */
function loadPublic(){
  try { return JSON.parse(safeStorageGet(STORAGE_PUBLIC) || '[]'); } catch(e){ return []; }
}
function savePublic(arr){
  try { safeStorageSet(STORAGE_PUBLIC, JSON.stringify(arr)); } catch(e){}
}

/* DM STORAGE --------------------------------------------------------- */
function pmKey(a, b) {
  return [a, b].sort().join('::');
}

function loadDM(a, b) {
  const key = pmKey(a, b);
  try { return JSON.parse(safeStorageGet(STORAGE_DM_PREFIX + key) || '[]'); } catch(e){ return []; }
}

function saveDM(a, b, arr) {
  const key = pmKey(a, b);
  try { safeStorageSet(STORAGE_DM_PREFIX + key, JSON.stringify(arr)); } catch(e){}
}

/* DM UNREAD ---------------------------------------------------------- */
function getUnreadMap() {
  try { return JSON.parse(safeStorageGet(STORAGE_DM_UNREAD) || '{}'); } catch(e){ return {}; }
}

function saveUnreadMap(map) {
  try { safeStorageSet(STORAGE_DM_UNREAD, JSON.stringify(map)); } catch(e){}
  // Every unread change funnels through here, so this is the one place that
  // has to tell the tab-title / favicon badge the count moved.
  if (window.MCFUnreadBadge) window.MCFUnreadBadge.refresh();
}

function incrementUnread(fromUser) {
  const map = getUnreadMap();
  map[fromUser] = (map[fromUser] || 0) + 1;
  saveUnreadMap(map);
}

function clearUnread(user) {
  const map = getUnreadMap();
  delete map[user];
  saveUnreadMap(map);
}

/* DM SIDEBAR (shared) -------------------------------------------------
   Canonical implementation for updating the DM partners sidebar. Placed
   in utils.js so all client scripts can call window.updateDMListSidebar()
   instead of implementing duplicate logic. Detects mobile vs desktop via
   the existing document.getElementById proxy and binds search input once.
--------------------------------------------------------------- */

function syncActiveDMListItem(partner) {
  const listContainer = $("dmSidebarList");
  if (!listContainer) return;
  listContainer.querySelectorAll('.dm-sidebar-item, .dm-row').forEach(el => {
    const isActive = !!partner && el.dataset.dmPartner === partner;
    el.classList.toggle('active', isActive);
    if (isActive) el.setAttribute('aria-current', 'true');
    else el.removeAttribute('aria-current');
  });
}

window.syncActiveDMListItem = syncActiveDMListItem;

async function updateDMListSidebar() {
  const sidebar = $("dmSidebar");
  if (!sidebar) return;

  const user = getSession();
  const listContainer = $("dmSidebarList") || sidebar.querySelector('.dm-list');
  const searchInput = $("dmSearch");

  if (!user) {
    if (listContainer) {
      listContainer.innerHTML = '<div class="small muted">Login to see DMs</div>';
    }
    if (typeof updateDMBadge === 'function') updateDMBadge();
    return;
  }

  const unread = getUnreadMap();

  try {
    const res = await fetch('/api/dm/partners', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: user.username })
    });
    const data = await res.json();
    const partners = (data.partners || []).filter(p => p && p !== user.username);
    const activePartner = window.activeDmPartner || null;
    if (activePartner && activePartner !== user.username && !partners.includes(activePartner)) {
      partners.unshift(activePartner);
    }

    const target = listContainer || (() => { const el = document.createElement('div'); el.id = 'dmSidebarList'; sidebar.appendChild(el); return el; })();

    const renderList = (filterTerm = '') => {
      target.innerHTML = '';
      const q = filterTerm.trim().toLowerCase();
      const currentActive = window.activeDmPartner || null;

      partners.forEach(other => {
        if (q && !other.toLowerCase().includes(q)) return;

        const item = document.createElement('div');
        item.className = 'dm-sidebar-item';
        item.dataset.dmPartner = other;
        item.setAttribute('role', 'button');
        item.tabIndex = 0;
        if (currentActive === other) {
          item.classList.add('active');
          item.setAttribute('aria-current', 'true');
        }

        if (other === 'SYSTEM') {
          item.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;width:100%;min-width:0">
              <div style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">🔔 System</div>
              ${unread[other] ? `<span class="dm-unread-badge">${unread[other]}</span>` : ''}
            </div>
          `;
        } else {
          item.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;width:100%;min-width:0">
              <div style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><span style="font-weight:700">@${escapeHtml(other)}</span></div>
              ${unread[other] ? `<span class="dm-unread-badge">${unread[other]}</span>` : ''}
            </div>
          `;
        }

        const selectPartner = () => {
          if (typeof openPrivateWindow === 'function') openPrivateWindow(other);
          if (!document.getElementById('dmChatPane') && sidebar && sidebar.style) {
            sidebar.style.display = 'none';
          }
        };
        item.addEventListener('click', selectPartner);
        item.addEventListener('keydown', e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            selectPartner();
          }
        });
        target.appendChild(item);
      });

      if (!target.innerHTML) target.innerHTML = '<div class="small muted">No DMs yet</div>';
    };

    renderList(searchInput?.value?.trim() || '');

    if (searchInput && !searchInput._dmBound) {
      searchInput._dmBound = true;
      searchInput.addEventListener('input', e => renderList(e.target.value || ''));
    }

    if (typeof updateDMBadge === 'function') updateDMBadge();
  } catch (err) {
    console.error('updateDMListSidebar error', err);
  }
}

window.updateDMListSidebar = updateDMListSidebar;

/* PROFILE CARD ------------------------------------------------------- */
window.updateProfileCard = function(user) {
  const card = document.getElementById('userProfileCard');
  
  if (!card) return;

  /* Logged out ------------------------------------------------------ */
  if (!user) {
    card.innerHTML = `
      <div style="font-size:14px;color:var(--muted)">🔒 Not logged in</div>
      <p style="margin:8px 0 0 0;color:var(--muted);font-size:12px">
        Login or register to see your profile
      </p>
    `;
    card.classList.remove('logged-in');
    return;
  }

  /* Logged in ------------------------------------------------------- */
  const displayName = user.display || user.displayName || user.username;
  const initials = displayName.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);

  const wins = user.stats?.wins || 0;
  const losses = user.stats?.losses || 0;
  const winRate = (wins + losses) > 0 ? ((wins / (wins + losses)) * 100).toFixed(0) : '0';

  const age = user.age ? `${user.age} years old` : 'Age not set';
  const bio = user.info || 'No bio';
  // Fighter physique (height 3'5"–8'0" menu / weight in lbs) — only render
  // the parts the fighter has actually filled in.
  const physique = (window.physiqueSummary
    ? window.physiqueSummary(user.height, user.weight)
    : [user.height, user.weight ? user.weight + ' lbs' : ''].filter(Boolean).join(' • '));

const avatarHtml = user.imageUrl
  ? `<img src="${escapeHtml(utilsImgSrc(user.imageUrl))}" alt="avatar" class="profile-avatar-img">`
  : escapeHtml(initials);

card.innerHTML = `
  <div class="profile-avatar">${avatarHtml}</div>

  <div class="profile-info">
    <div class="profile-name">${escapeHtml(displayName)}</div>
    <div class="profile-status">@${escapeHtml(user.username)}</div>

    <div class="profile-details">
      <div class="profile-age">${escapeHtml(age)}</div>
      ${physique ? `<div class="profile-physique">${escapeHtml(physique)}</div>` : ''}
      <div class="profile-bio">${escapeHtml(bio)}</div>
    </div>

    <div class="profile-stats">
      <div class="profile-stat">
        <div class="profile-stat-value">${wins}</div>
        <div class="profile-stat-label">Wins</div>
      </div>
      <div class="profile-stat">
        <div class="profile-stat-value">${losses}</div>
        <div class="profile-stat-label">Losses</div>
      </div>
      <div class="profile-stat">
        <div class="profile-stat-value">${winRate}%</div>
        <div class="profile-stat-label">Win Rate</div>
      </div>
    </div>
  </div>
  <section class="self-profile-photos">
    <h3>Photos</h3>
    <div id="selfProfilePhotos" class="profile-photo-grid"></div>
  </section>
  <div id="selfProfileStories"></div>
  <div id="selfProfilePendingStories"></div>

  <button id="btnEditProfile" class="ghost">Edit Profile</button>
  <button id="btnAccountSettings" class="ghost">⚙️ Account Settings</button>
  <button id="logoutBtn" class="profile-logout ghost">Logout</button>
`;

  card.classList.add('logged-in');

  renderProfilePhotoGallery(
    document.getElementById('selfProfilePhotos'),
    user.extraPhotos,
    'Upload extra photos from Edit Profile'
  );

  const selfAvatar = card.querySelector('.profile-avatar-img');
  if (selfAvatar && user.imageUrl) {
    selfAvatar.style.cursor = 'pointer';
    selfAvatar.addEventListener('click', () => openProfilePhotoPopup(user.imageUrl));
  }

  // Load stories after containers exist in the DOM
  loadSelfStories(user.username);
  loadSelfPendingStories(user.username);

  /* Attach Logout Listener ------------------------------------------ */
  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', () => {
      if (window.logout) window.logout();
    });
  }

  /* Attach Edit Profile Listener ------------------------------------ */
  const editBtn = document.getElementById('btnEditProfile');
  if (editBtn) {
    editBtn.addEventListener('click', () => {
      const u = getSession();
      if (!u) return;

      // Pre-fill modal fields (handled in profile.js)
      if (window.openEditProfileModal) {
        window.openEditProfileModal(u);
      } else {
        // Fallback: show modal directly
        const modal = document.getElementById('modalEditProfile');
        if (modal) show(modal);
      }
    });
  }

  /* Attach Account Settings Listener -------------------------------- */
  const acctBtn = document.getElementById('btnAccountSettings');
  if (acctBtn) {
    acctBtn.addEventListener('click', () => {
      const u = getSession();
      if (!u) return;
      if (window.openAccountSettingsModal) {
        window.openAccountSettingsModal();
      } else {
        const modal = document.getElementById('modalAccountSettings');
        if (modal) show(modal);
      }
    });
  }

};

/* Clip (GIF / short video) helpers ----------------------------------------
   Shared by chat.js (rooms), pm.js (DMs + story popup) and the story viewer.
   Clips are uploaded to /api/upload-clip, stored on the server and served
   back from the same-origin /clips route, so no proxy rewriting is needed.
------------------------------------------------------------------------ */
const CLIP_MIME_TYPES = new Set(["image/gif", "video/mp4", "video/webm"]);
window.CLIP_MIME_TYPES = CLIP_MIME_TYPES;

function isClipFile(file) {
  return !!file && (CLIP_MIME_TYPES.has(file.type) || /\.gif$/i.test(file.name || ""));
}
window.isClipFile = isClipFile;

async function uploadClipToServer(file) {
  const form = new FormData();
  form.append("clip", file); // MUST be "clip" to match multer on the server

  const res = await fetch("/api/upload-clip", {
    method: "POST",
    body: form
  });

  return await res.json(); // { ok, clipUrl, clipType, size } | { ok: false, error }
}
window.uploadClipToServer = uploadClipToServer;

// Build the DOM node for a stored clip: <img> for GIFs, <video> for clips.
function createClipElement(clipUrl, clipType) {
  const isGif = clipType === "gif";
  const el = isGif ? document.createElement("img") : document.createElement("video");
  el.src = clipUrl;
  el.className = "chat-clip";
  if (isGif) {
    el.alt = "GIF clip";
  } else {
    el.controls = true;
    el.playsInline = true;
    el.preload = "metadata";
  }
  return el;
}
window.createClipElement = createClipElement;

/* Story viewer popup -----------------------------------------------------
   The viewer itself lives in public/js/story-ui.js, which every client loads:
   it renders the light story markup, scrolls long stories (the old box had
   overflow-y:hidden, so anything longer than the screen was unreachable),
   pages between stories, and can copy a permalink or export the text.
------------------------------------------------------------------------ */
function openStoryViewer(title, storyText, clipUrl, clipType) {
  if (window.StoryUI) return window.StoryUI.openViewer(title, storyText, clipUrl, clipType);

  // Last-resort fallback if story-ui.js did not load.
  alert(`${title || "Story"}\n\n${storyText || ""}`);
}
window.openStoryViewer = openStoryViewer;

async function loadSelfStories(username) {
  const res = await fetch("/api/story/list?username=" + encodeURIComponent(username));
  const data = await res.json();

  const box = document.getElementById("selfProfileStories");
  if (!box) return;

  box.innerHTML = "<h3>Stories</h3>";

  const stories = (data && data.stories) || [];
  const holder = document.createElement("div");
  box.appendChild(holder);

  if (!window.StoryUI) {
    holder.innerHTML = stories.length
      ? stories.map(s => `<div class="small">${escapeHtml(s.title || "Untitled story")}</div>`).join("")
      : "<div class='small muted'>No approved stories yet</div>";
    return;
  }

  // Rows carry the actions the viewer is allowed: your own stories can be
  // opened, linked, edited (which re-opens approval) or deleted.
  window.StoryUI.setReadingList(stories);
  window.StoryUI.renderStoryList(holder, stories, {
    username,
    emptyText: "No approved stories yet",
    onChange: () => loadSelfStories(username)
  });
}

async function loadSelfPendingStories(username) {
  const res = await fetch("/api/story/pending?username=" + encodeURIComponent(username));
  const data = await res.json();

  const box = document.getElementById("selfProfilePendingStories");
  if (!box) return;

  box.innerHTML = "<h3>Pending Approval</h3>";

  const stories = (data && data.stories) || [];
  const declined = (data && data.declined) || [];
  const holder = document.createElement("div");
  box.appendChild(holder);

  if (!window.StoryUI) {
    holder.innerHTML = stories.length
      ? stories.map(s => `<div class="small">${escapeHtml(s.title || "Untitled story")}</div>`).join("")
      : "<div class='small muted'>No pending stories</div>";
    return;
  }

  // Waiting stories offer Approve / Decline to the partner and Resend / Edit /
  // Withdraw to the author; refused stories stay visible to their author with
  // the reason and a "Revise & resubmit" button.
  window.StoryUI.renderPendingList(holder, {
    username,
    stories,
    declined,
    onChange: () => {
      loadSelfPendingStories(username);
      loadSelfStories(username);
    }
  });
}

// View-profile helpers (used by chat.js openUserProfile)
async function loadStories(username) {
  const res = await fetch("/api/story/list?username=" + encodeURIComponent(username));
  const data = await res.json();

  const box = document.getElementById("profileStories");
  if (!box) return;

  box.innerHTML = "";

  const stories = (data && data.stories) || [];
  const holder = document.createElement("div");
  box.appendChild(holder);

  if (!window.StoryUI) {
    holder.innerHTML = stories.length
      ? stories.map(s => `<div class="small">${escapeHtml(s.title || "Untitled story")}</div>`).join("")
      : "<div class='small muted'>No approved stories yet</div>";
    return;
  }

  window.StoryUI.setReadingList(stories);
  window.StoryUI.renderStoryList(holder, stories, {
    username,
    emptyText: "No approved stories yet",
    onChange: () => loadStories(username)
  });
}

async function loadRelationships(username) {
  const res = await fetch("/api/relationship/list?username=" + encodeURIComponent(username));
  const data = await res.json();

  // Prefer view-profile container, fall back to self-profile card
  const box =
    document.getElementById("profileRelationships") ||
    document.getElementById("vpRelationships");
  if (!box) return;

  box.innerHTML = "";

  if (!data.relationships || !data.relationships.length) {
    box.innerHTML = '<div class="small muted">No relationships</div>';
    return;
  }

  data.relationships.forEach(r => {
    const other = r.requester === username ? r.target : r.requester;

    const div = document.createElement("div");
    div.className = "relationship-item";
    div.innerHTML = `
      <strong>${escapeHtml(r.type)}</strong> with ${escapeHtml(other)}
    `;
    box.appendChild(div);
  });
}

async function loadPendingRelationships(username) {
  const res = await fetch("/api/relationship/pending?username=" + encodeURIComponent(username));
  const data = await res.json();

  const box = document.getElementById("vpPendingRelationships");
  if (!box) return;

  box.innerHTML = "";

  if (!data.relationships || !data.relationships.length) {
    box.innerHTML = '<div class="small muted">None pending</div>';
    return;
  }

  data.relationships.forEach(r => {
    const div = document.createElement("div");
    div.className = "relationship-item pending";
    div.innerHTML = `
      <strong>${escapeHtml(r.type)}</strong> with ${escapeHtml(r.target)}
      <div class="tiny muted">Waiting for ${escapeHtml(r.target)} to approve…</div>
    `;
    box.appendChild(div);
  });
}

async function loadRelationshipTimeline(username) {
  const res = await fetch("/api/relationship/timeline?username=" + encodeURIComponent(username));
  const data = await res.json();

  const box =
    document.getElementById("profileTimeline") ||
    document.getElementById("vpTimeline");
  if (!box) return;

  box.innerHTML = "";

  if (!data.timeline || !data.timeline.length) {
    box.innerHTML = '<div class="small muted">No timeline events</div>';
    return;
  }

  data.timeline.forEach(event => {
    const div = document.createElement("div");
    div.className = "timeline-item";
    const when = event.approvedAt || event.createdAt;
    div.innerHTML = `
      <div class="tiny muted">${when ? new Date(when).toLocaleDateString() : ''}</div>
      <div>${escapeHtml(event.type || '')}${event.with ? ' with ' + escapeHtml(event.with) : ''}</div>
    `;
    box.appendChild(div);
  });
}

// Expose helpers globally
window.loadStories = loadStories;
// Kept for callers written against the old profile API.
window.loadPendingStories = loadSelfPendingStories;
window.loadRelationships = loadRelationships;
window.loadPendingRelationships = loadPendingRelationships;
window.loadRelationshipTimeline = loadRelationshipTimeline;

/* SESSION UI SYNC ---------------------------------------------------- */
window.updateUIForSession = function() {
  const user = getSession();
  updateProfileCard(user);
  updateAdminButtonVisibility(user);
  if (typeof updateAccountSettingsButtonVisibility === 'function') updateAccountSettingsButtonVisibility(user);
};

/* LOAD PROFILE ON PAGE LOAD ------------------------------------------
   The cached member record is rendered straight away so the UI does not flash
   a signed-out state on every reload, and then confirmed against the server.
   /api/me answers from the session token alone, so a record that was edited in
   devtools, left over from a previous member on this browser, or issued before
   a ban or password change does not survive the check.
-------------------------------------------------------------------- */
async function verifyStoredSession(){
  const cached = getSession();
  if (!cached) return null;

  try {
    const resp = await authFetch('/api/me');
    if (!resp.ok) {
      // 401: the token is gone, expired, or the account was banned/deleted.
      clearSession();
      safeStorageRemove('currentUser');
      return null;
    }
    const data = await resp.json();
    if (!data || !data.ok || !data.user) return null;

    // The server's copy is authoritative — pick up profile edits made from
    // another device without waiting for the next login.
    setSession(data.user);
    return data.user;
  } catch(e){
    // Offline or a failed request is not a sign-out: keep the cached session
    // and let the next attempt confirm it.
    return cached;
  }
}
window.verifyStoredSession = verifyStoredSession;

window.addEventListener('load', async () => {
  // Prefer session storage; fall back to currentUser for legacy sessions
  const sessionUser = getSession();
  let legacyUser = null;
  try {
    const rawLegacy = safeStorageGet('currentUser');
    legacyUser = rawLegacy ? JSON.parse(rawLegacy) : null;
  } catch (e) {}
  const user = sessionUser || legacyUser;
  if (user && !sessionUser) setSession(user);
  updateProfileCard(user);
  updateAdminButtonVisibility(user);
  if (typeof updateAccountSettingsButtonVisibility === 'function') updateAccountSettingsButtonVisibility(user);

  const verified = await verifyStoredSession();
  if (!verified && user) {
    // The remembered session is no longer valid — drop back to signed out.
    if (typeof updateUIForSession === 'function') updateUIForSession();
    if (typeof updateDMListSidebar === 'function') updateDMListSidebar();
    if (typeof updateDMBadge === 'function') updateDMBadge();
    if (window.socket && window.socket.connected) window.socket.emit('logout');
  } else if (verified) {
    updateProfileCard(verified);
    updateAdminButtonVisibility(verified);
    if (typeof updateAccountSettingsButtonVisibility === 'function') updateAccountSettingsButtonVisibility(verified);
  }
});

const STORAGE_ROOM_UNREAD = 'cw_room_unread';

function getRoomUnread() {
  try { return JSON.parse(safeStorageGet(STORAGE_ROOM_UNREAD) || '{}'); } catch(e){ return {}; }
}

function saveRoomUnread(map) {
  try { safeStorageSet(STORAGE_ROOM_UNREAD, JSON.stringify(map)); } catch(e){}
  if (window.MCFUnreadBadge) window.MCFUnreadBadge.refresh();
}

function incrementRoomUnread(roomId) {
  const map = getRoomUnread();
  map[roomId] = (map[roomId] || 0) + 1;
  saveRoomUnread(map);
}

function clearRoomUnread(roomId) {
  const map = getRoomUnread();
  delete map[roomId];
  saveRoomUnread(map);
}

