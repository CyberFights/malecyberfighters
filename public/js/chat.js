/* Use the shared direct-first image loader. If a browser blocks an ImgBB /
 * Discord image, image-proxy.js retries it once through the same-origin proxy.
 * Falls back to the raw URL if that helper has not loaded. */
function chatImgSrc(value) {
  if (typeof window !== 'undefined' && typeof window.imgSrc === 'function') return window.imgSrc(value);
  return value == null ? '' : String(value);
}

// GIF / short video attachment — member-uploaded clips and AI-generated video
// use the same /clips URL shape on public, room and DM messages.
function chatClipHtml(msg) {
  if (!msg || !msg.clipUrl) return '';
  const url = escapeHtml(msg.clipUrl);
  return msg.clipType === 'gif'
    ? `<img src="${url}" class="chat-clip" alt="GIF clip" data-url="${url}">`
    : `<video src="${url}" class="chat-clip" controls playsinline preload="metadata"></video>`;
}

function bindChatClipClicks(root) {
  root.querySelectorAll('.chat-clip[alt="GIF clip"]').forEach(el => {
    el.addEventListener('click', () => window.open(el.dataset.url || el.src, '_blank'));
  });
}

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
function show(el){
  if (!el) return;
  if (el.hasAttribute('data-dialog-a11y') && window.MCFDialogAccessibility) {
    window.MCFDialogAccessibility.open(el);
    return;
  }
  el.style.display = 'flex';
  if (el.hasAttribute('aria-hidden')) el.setAttribute('aria-hidden', 'false');
}
function hide(el){
  if (!el) return;
  if (el.hasAttribute('data-dialog-a11y') && window.MCFDialogAccessibility) {
    window.MCFDialogAccessibility.close(el);
    return;
  }
  el.style.display = 'none';
  if (el.hasAttribute('aria-hidden')) el.setAttribute('aria-hidden', 'true');
}

function escapeHtml(str){
  if (!str) return '';
  return str.replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}

function getSession(){
  if (typeof window !== 'undefined' && typeof window.getSession === 'function' && window.getSession !== getSession) {
    try {
      const s = window.getSession();
      if (s) return s;
    } catch (_) {}
  }
  try {
    const raw = (typeof window !== 'undefined' && typeof window.safeStorageGet === 'function')
      ? window.safeStorageGet('cw_session_v1')
      : ((typeof localStorage !== 'undefined' && localStorage.getItem('cw_session_v1')) ||
         (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('cw_session_v1')));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// A message is "mine" (eligible for editing) only when it was sent by the
// current session user. Compared case-insensitively so a username case
// mismatch can never cause someone else's message to appear editable.
function isOwnMessage(msg){
  const s = getSession();
  if (!s || !msg) return false;
  const from = String(msg.from || '').toLowerCase();
  const me = String(s.username || '').toLowerCase();
  return from.length > 0 && from === me;
}

function fileToBase64(file) {
  return new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => {
      const base64 = reader.result.split(",")[1]; // remove data:image/... prefix
      resolve(base64);
    };
    reader.readAsDataURL(file);
  });
}

async function uploadImageToServer(file) {
  const form = new FormData();
  form.append("image", file);

  const res = await fetch("/api/upload-image", {
    method: "POST",
    body: form
  });

  return await res.json(); // { ok: true, imageUrl: "https://..." }
}

/* ============================================================
   NEW PUBLIC CHAT MESSAGE SOUND
============================================================ */
let publicMessageSound = null;

function playPublicMessageSound(){
  try {
    const settings = typeof window.getNotificationSoundSettings === 'function'
      ? window.getNotificationSoundSettings() : { enabled: true, volume: 1 };
    if (!settings.enabled || settings.volume <= 0) return;
    if (!publicMessageSound){
      publicMessageSound = new Audio('/sounds/computer.mp3');
      publicMessageSound.preload = 'auto';
    }
    publicMessageSound.currentTime = 0;
    publicMessageSound.volume = settings.volume;
    const p = publicMessageSound.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch (e) {
    // Ignore audio errors (e.g., browser autoplay policy).
  }
}

/* ============================================================
   AVATAR RENDERING
============================================================ */
function renderMessageAvatar(username, display, imageUrl, size = 36){
  const initials = (display || username || '?')
    .split(' ')
    .map(n => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  if (imageUrl){
    return `<img src="${chatImgSrc(imageUrl)}" class="avatar-img" style="width:${size}px;height:${size}px">`;
  }

  return `<div class="avatar-fallback" style="width:${size}px;height:${size}px">${initials}</div>`;
}

/* ============================================================
   QUICK ROSTER
============================================================ */
function renderQuickRoster(){
  const el = $('quickRoster');
  if (!el) return;

  el.innerHTML = '';

  (window.users || []).slice(0, 6).forEach(u => {
    const avatar = renderMessageAvatar(u.username, u.display, u.imageUrl, 40);

    const div = document.createElement('div');
    div.className = 'user-row';
    div.innerHTML = `
      <div class="avatar-wrapper">${avatar}</div>
      <div style="flex:1">
        <div style="font-weight:700">${u.display}</div>
        <div class="small">@${u.username}</div>
      </div>
      <div class="status online"></div>
    `;

    el.appendChild(div);
  });
}

/* ============================================================
   FULL ROSTER PAGE
============================================================ */
function renderRosterPage(){
  const el = $('rosterPage');
  if (!el) return;

  el.innerHTML = '';

  (window.users || []).forEach(u => {
    const avatar = renderMessageAvatar(u.username, u.display, u.imageUrl, 44);

    const row = document.createElement('div');
    row.className = 'user-row';
    row.innerHTML = `
      ${avatar}
      <div style="flex:1">
        <div style="font-weight:700">${u.display}</div>
        <div class="small">@${u.username}</div>
      </div>
      <button class="small-btn" data-user="${u.username}">Message</button>
    `;

    el.appendChild(row);
  });

  el.querySelectorAll('.small-btn').forEach(btn => {
    btn.addEventListener('click', e => openPrivateWindow(e.target.dataset.user));
  });
}
// PAGINATION SETTINGS (declared early so handlers can use them)
let rosterPage = 1;
const rosterPerPage = 12;

// RENDER ROSTER POPUP
function renderRosterPopup() {
  const list = $('rosterPage');
  if (!list) return;

  const searchEl = $('rosterSearch');
  const search = searchEl?.value || '';
  const tagFilter = $('rosterTagFilter');
  const tag = tagFilter ? tagFilter.value : '';
  const pageLabel = $('rosterPageNumber');

  list.innerHTML = '';

  let sorted = [...(window.allUsers || [])];

  // SORT NEWEST FIRST
  sorted.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

  // SEARCH FILTER — members' names and their tags ("heel", "singlet", "vers"),
  // plus the exact-tag dropdown. ProfileTags keeps this identical to mobile.js.
  if (window.ProfileTags) {
    sorted = window.ProfileTags.filterRoster(sorted, { query: search, tag });
  } else {
    const needle = search.trim().toLowerCase();
    sorted = sorted.filter(u => {
      if (!needle) return true;
      const name = (u.username || '').toLowerCase();
      const display = (u.display || '').toLowerCase();
      return name.includes(needle) || display.includes(needle);
    });
  }

  // PAGINATION
  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / rosterPerPage));

  if (rosterPage > totalPages) rosterPage = totalPages;

  const start = (rosterPage - 1) * rosterPerPage;
  const end = start + rosterPerPage;

  const pageItems = sorted.slice(start, end);

  // RENDER USERS
  pageItems.forEach(u => {
    const div = document.createElement('div');
    div.className = 'roster-user user-row';

    const display = u.display || u.username || '?';
    const avatar = u.imageUrl
      ? `<img src="${chatImgSrc(u.imageUrl)}" class="roster-avatar" style="width:44px;height:44px;border-radius:8px;object-fit:cover">`
      : `<div class="avatar-fallback roster-avatar" style="width:44px;height:44px;display:flex;align-items:center;justify-content:center">${display[0]}</div>`;

    div.innerHTML = `
      ${avatar}
      <div style="flex:1">
        <div class="roster-name" style="font-weight:700">${escapeHtml(display)}</div>
        <div class="roster-username small">@${escapeHtml(u.username || '')}</div>
      </div>
    `;

    // The member's tags, one compact line — what the search above matches on.
    const summary = window.ProfileTags ? window.ProfileTags.tagSummary(u.tags, 3) : '';
    if (summary) {
      const tagLine = document.createElement('div');
      tagLine.className = 'roster-tags small';
      tagLine.textContent = summary;
      div.appendChild(tagLine);
    }

    div.addEventListener('click', () => openUserProfile(u.username));
    list.appendChild(div);
  });

  if (pageLabel) pageLabel.textContent = `Page ${rosterPage} / ${totalPages}`;
}

// TAG FILTER — every catalogue tag, grouped by category, plus the Clear
// button that only shows while a tag is selected. Built on first open so the
// page does not pay for 60 <option>s nobody has asked to see yet.
function fillRosterTagFilter() {
  const select = $('rosterTagFilter');
  if (!select || !window.ProfileTags) return;

  if (!select.options.length) window.ProfileTags.fillTagFilter(select);

  const clear = $('rosterTagClear');
  if (clear) clear.style.display = select.value ? '' : 'none';
}

function resetRosterTagFilter() {
  const select = $('rosterTagFilter');
  if (select) select.value = '';
  const clear = $('rosterTagClear');
  if (clear) clear.style.display = 'none';
  rosterPage = 1;
  renderRosterPopup();
}

async function openRosterModal() {
  const modal = $('modalRoster');
  if (modal) modal.style.display = 'flex';

  fillRosterTagFilter();

  try {
    const res = await authFetch('/api/allUsers');
    const data = await res.json();
    if (data.success) {
      window.allUsers = data.users;
      rosterPage = 1;
      renderRosterPopup();
      return;
    }
    // The roster is members-only, so a signed-out visitor is told that rather
    // than being shown an empty popup with no explanation.
    const list = $('rosterPage') || $('rosterList');
    if (res.status === 401 && list) {
      list.innerHTML = '<div class="small muted">Sign in to see the member roster.</div>';
    }
  } catch (err) {
    console.error('Failed to load roster', err);
  }
}


// OPEN PROFILE (hook into your existing profile modal)
function openUserProfile(username) {
  const sessionUser = typeof getSession === 'function' ? getSession() : null;
  const user = (window.allUsers || []).find(u => u.username === username) ||
    (window.users || []).find(u => u.username === username) ||
    (sessionUser?.username === username ? sessionUser : null);
  if (!user) return;

  // Existing profile fields
  if ($('vpName')) $('vpName').textContent = user.display || user.username;
  if ($('vpUsername')) $('vpUsername').textContent = user.username;
  if ($('vpBio')) $('vpBio').textContent = user.info || "No bio provided";
  if ($('vpWins')) $('vpWins').textContent = user.wins ?? user.stats?.wins ?? 0;
  if ($('vpLosses')) $('vpLosses').textContent = user.losses ?? user.stats?.losses ?? 0;
  if ($('vpLang')) $('vpLang').textContent = user.language || "Unknown";
  if ($('vpAge')) $('vpAge').textContent = user.age || "Unknown";
  if ($('vpHeight')) $('vpHeight').textContent = user.height || "Unknown";
  if ($('vpWeight')) $('vpWeight').textContent = (user.weight != null && user.weight !== "") ? user.weight + " lbs" : "Unknown";
  // Last time on: "Online" while they hold a socket, otherwise "Active 2h ago"
  // from the lastSeenAt the server stamps on every presence transition. The
  // online list (window.users) is the live truth; /api/allUsers only carries
  // the timestamp.
  if ($('vpLastSeen')) {
    const seenEl = $('vpLastSeen');
    const onlineNow = (window.users || []).some(u => u && u.username === user.username);
    const presence = { online: onlineNow, lastSeenAt: user.lastSeenAt || null };
    // Marked as a presence slot so i18n.js re-translates it on language change.
    seenEl.dataset.mcfPresence = JSON.stringify(presence);
    let seenLabel = (window.MCFI18N && typeof window.MCFI18N.presenceLabel === 'function')
      ? window.MCFI18N.presenceLabel(presence)
      : '';
    if (!seenLabel) {
      seenLabel = onlineNow
        ? 'Online'
        : (presence.lastSeenAt && window.MCF ? 'Active ' + MCF.agoLabel(presence.lastSeenAt) : 'Unknown');
    }
    seenEl.textContent = seenLabel;
  }
  // The federation they wrestle for, when they are in one. A member in none
  // keeps the row hidden instead of showing an empty field.
  const federationRow = $('vpFederationRow');
  if (federationRow) {
    const federationName = (window.MCF && typeof window.MCF.federationName === 'function')
      ? window.MCF.federationName(user)
      : ((user.federation && user.federation.name) || '');
    if ($('vpFederation')) $('vpFederation').textContent = federationName;
    federationRow.style.display = federationName ? '' : 'none';
  }
  if ($('vpColorBox')) $('vpColorBox').style.background = user.color || "#7fd8ff";
  if ($('vpAvatar')) {
    const avatar = $('vpAvatar');
    avatar.src = chatImgSrc(user.imageUrl) || "/images/mcf-192.png";
    // The main photo opens in the same overlay as the gallery, over this
    // profile, so Close returns to the profile instead of a separate window.
    avatar.style.cursor = user.imageUrl ? 'pointer' : '';
    avatar.onclick = user.imageUrl && window.openProfilePhotoPopup
      ? () => window.openProfilePhotoPopup(user.imageUrl)
      : null;
  }
  if (window.renderProfilePhotoGallery) {
    window.renderProfilePhotoGallery($('vpExtraPhotos'), user.extraPhotos);
  }
  // Fighter tags, as chips. A member who has not picked any gets the empty
  // note rather than an empty gap (they may not be a member we know about —
  // the profile can be opened from a chat row before /api/allUsers lands).
  if (window.ProfileTags) {
    window.ProfileTags.renderChips($('vpTags'), user.tags, { empty: 'No tags yet' });
  }

  const currentUser = typeof getSession === 'function' ? getSession() : null;
  const isSelf = currentUser?.username === user.username;
  if ($('vpDMButton')) $('vpDMButton').style.display = isSelf ? 'none' : '';
  if ($('vpBlockButton')) $('vpBlockButton').style.display = isSelf ? 'none' : '';
  if ($('vpRelationshipSection')) $('vpRelationshipSection').style.display = isSelf ? 'none' : '';

  document.getElementById("vpBlockButton").onclick = async () => {
    const me = getSession();
    if (!me) return;

    if (!confirm("Block this user? They will not be able to DM you.")) return;

    const res = await fetch("/api/block-user", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: me.username,
        target: username
      })
    });

    const data = await res.json();

    if (data.ok) {
      alert("User blocked.");
    } else {
      alert("Failed to block user.");
    }
  };

  // Load stories + relationships + timeline
  loadStories(username);
  
  loadRelationships(username);
  
  loadRelationshipTimeline(username);

  // Reset dropdown
  $('vpRelationshipSelect').value = "";

  // Attach relationship request handler
  $('vpRelationshipSend').onclick = async () => {
    const type = $('vpRelationshipSelect').value;
    if (!type) return alert("Select a relationship first");

    const requester = getSession().username;
    const target = user.username;

    const res = await fetch("/api/relationship/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requester, target, type })
    });

    const data = await res.json();
    if (!data.ok) return alert("Failed to send request");

    alert("Relationship request sent!");
  };

  $('modalViewProfile').style.display = "flex";
  document.getElementById("vpDMButton").onclick = () => {
    // Close the profile card (and the roster behind it, if that is where this
    // profile was opened from) before showing the conversation.
    if (typeof window.closeUserBrowsingPopups === 'function') window.closeUserBrowsingPopups();
    else {
      if ($('modalViewProfile')) $('modalViewProfile').style.display = 'none';
      if ($('modalRoster')) $('modalRoster').style.display = 'none';
    }
    openPrivateWindow(username);
  };
}

$('vpClose')?.addEventListener('click', () => {
  if ($('modalViewProfile')) $('modalViewProfile').style.display = "none";
});

// OPEN ROSTER POPUP
$('btnRoster')?.addEventListener('click', openRosterModal);

// Open the signed-in user's profile from the compact mobile header.
$('btnMyProfile')?.addEventListener('click', () => {
  const user = typeof getSession === 'function' ? getSession() : null;
  if (user) openUserProfile(user.username);
});

// CLOSE ROSTER POPUP
$('rosterClose')?.addEventListener('click', () => {
  if ($('modalRoster')) $('modalRoster').style.display = 'none';
});

// SEARCH FILTER — names and tags ("heel", "singlet", "vers")
$('rosterSearch')?.addEventListener('input', () => {
  rosterPage = 1;
  renderRosterPopup();
});

// TAG FILTER — one exact tag from the dropdown, or Clear to drop it
$('rosterTagFilter')?.addEventListener('change', () => {
  const clear = $('rosterTagClear');
  if (clear) clear.style.display = $('rosterTagFilter').value ? '' : 'none';
  rosterPage = 1;
  renderRosterPopup();
});

$('rosterTagClear')?.addEventListener('click', resetRosterTagFilter);

// PAGINATION BUTTONS
$('rosterPrev')?.addEventListener('click', () => {
  if (rosterPage > 1) {
    rosterPage--;
    renderRosterPopup();
  }
});

$('rosterNext')?.addEventListener('click', () => {
  rosterPage++;
  renderRosterPopup();
});

/* ============================================================
   STORY ARCHIVES — every approved story from every member
============================================================ */
/**
 * Story archives.
 *
 * Searching and paging happen on the server now (public/js/story-ui.js drives
 * the same modal on desktop and mobile): the old version downloaded every
 * published story and then filtered by username in the browser, so it could
 * not find a story by its title or by anything written in it, and grew without
 * bound as the archives filled up.
 */
function renderArchivesPopup() {
  return openArchivesModal();
}

async function openArchivesModal() {
  const modal = $('modalArchives');
  if (modal) modal.style.display = 'flex';

  if (!window.StoryUI) {
    const list = $('archivesList');
    if (list) list.innerHTML = '<div class="small muted" style="padding:12px">The archives are still loading — try again.</div>';
    return;
  }

  await window.StoryUI.openArchives({
    username: (typeof getSession === 'function' && getSession() ? getSession().username : null)
  });
}

// OPEN ARCHIVES POPUP
$('btnArchives')?.addEventListener('click', openArchivesModal);

// CLOSE ARCHIVES POPUP
$('archivesClose')?.addEventListener('click', () => {
  if ($('modalArchives')) $('modalArchives').style.display = 'none';
});

async function loadStories(username) {
  const res = await fetch("/api/story/list?username=" + encodeURIComponent(username));
  const data = await res.json();

  const box = document.getElementById("profileStories");
  if (!box) return;
  box.innerHTML = "<h3>Stories</h3>";

  const stories = (data && data.stories) || [];

  // The shared list renders the reading rows and, for your own stories, the
  // Edit / Delete / Share actions (utils.js loadSelfStories does the same).
  if (window.StoryUI) {
    window.StoryUI.setReadingList(stories);
    const holder = document.createElement("div");
    box.appendChild(holder);
    window.StoryUI.renderStoryList(holder, stories, {
      username: (typeof getSession === "function" && getSession() ? getSession().username : username),
      emptyText: "No approved stories",
      onChange: () => loadStories(username)
    });
    return;
  }

  if (!stories.length) {
    box.innerHTML += "<div class='small muted'>No approved stories</div>";
    return;
  }

  stories.forEach(s => {
    // Stories are saved to both the owner's and the partner's profile
    const other = s.owner === username ? s.partner : s.owner;
    const title = s.title || `Story with ${other}`;
    const div = document.createElement("div");
    div.className = "story-item";
    div.innerHTML = `
      <div><strong>${escapeHtml(title)}</strong></div>
      <div class="small">${escapeHtml(other)} — ${new Date(s.createdAt).toLocaleDateString()}</div>
    `;
    div.onclick = () => openStoryViewer(title, s.story, s.clipUrl, s.clipType);
    box.appendChild(div);
  });
}

async function loadRelationships(username) {
  const res = await fetch("/api/relationship/list?username=" + encodeURIComponent(username));
  const data = await res.json();

  const box = document.getElementById("profileRelationships");
  if (!box) return;
  box.innerHTML = "<h3>Relationships</h3>";

  if (!data.relationships || !data.relationships.length) {
    box.innerHTML += "<div class='small muted'>No relationships</div>";
    return;
  }

  data.relationships.forEach(r => {
    const other = r.requester === username ? r.target : r.requester;
    const cls = REL_COLORS[r.type] || "rel-friend";

    const div = document.createElement("div");
    div.className = `relationship-item ${cls}`;
    div.innerHTML = `
      <strong>${escapeHtml(r.type)}</strong> with ${escapeHtml(other)}
    `;
    box.appendChild(div);
  });
}

async function loadRelationshipTimeline(username) {
  const res = await fetch("/api/relationship/timeline?username=" + encodeURIComponent(username));
  const data = await res.json();

  const box = document.getElementById("profileTimeline");
  if (!box) return;
  box.innerHTML = "<h3>Relationship Timeline</h3>";

  const events = data.timeline || [];

  if (!events.length) {
    box.innerHTML += "<div class='small muted'>No relationship history</div>";
    return;
  }

  events.forEach(e => {
    const div = document.createElement("div");
    const cls = REL_COLORS[e.type] || "rel-friend";
    div.className = `timeline-item ${cls}`;

    div.innerHTML = `
      <div class="timeline-date">${new Date(e.approvedAt).toLocaleString()}</div>
      <div class="timeline-desc">
        ${escapeHtml(e.type)} with <strong>${escapeHtml(e.with)}</strong>
      </div>
    `;

    box.appendChild(div);
  });
}

// Expose for other modules
window.loadStories = loadStories;
window.loadRelationships = loadRelationships;
window.loadRelationshipTimeline = loadRelationshipTimeline;
window.openUserProfile = openUserProfile;
window.openRosterModal = openRosterModal;



/* ============================================================
   ONLINE LIST
============================================================ */
function renderOnlineList(){
  const el = $('onlineList');
  if (!el) return;

  el.innerHTML = '';

  (window.users || []).forEach(u => {
    const avatar = renderMessageAvatar(u.username, u.display, u.imageUrl, 36);
    const display = u.display || u.username;

    // Every row opens that member's ProfileCard (public/js/profile-card.js).
    // The PM button keeps its own job, so it stops the click from bubbling
    // up to the row and opening the card on top of the conversation.
    const row = document.createElement('div');
    row.className = 'online-row';
    row.dataset.user = u.username;
    row.setAttribute('role', 'button');
    row.setAttribute('aria-label', `Open ${display}'s profile card`);
    row.setAttribute('aria-haspopup', 'dialog');
    row.tabIndex = 0;
    row.style.display = 'flex';
    row.style.justifyContent = 'space-between';

    row.innerHTML = `
      <div class="holo-avatar" style="display:flex;gap:8px;align-items:center">
        ${avatar}
        <div>
          <div style="font-weight:700">${escapeHtml(display)}</div>
          <div class="small">@${escapeHtml(u.username)}</div>
        </div>
      </div>
      <button class="small-btn" data-user="${escapeHtml(u.username)}">PM</button>
    `;

    row.addEventListener('click', () => openMemberCard(u));
    row.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
      e.preventDefault();
      openMemberCard(u);
    });

    const pm = row.querySelector('.small-btn');
    if (pm) {
      pm.addEventListener('click', e => {
        e.stopPropagation();
        openPrivateWindow(pm.dataset.user);
      });
    }

    el.appendChild(row);
  });
}

/* The ProfileCard popup owns the rendering; fall back to the plain profile
   modal on a page that has not loaded profile-card.js. */
function openMemberCard(user){
  if (!user) return;
  if (typeof window.openProfileCard === 'function') window.openProfileCard(user);
  else openUserProfile(user.username);
}

/* DM sidebar provided by utils.js */


/* ============================================================
   PRESENCE UPDATES
============================================================ */
socket.on('presence', users => {
  window.users = users;
  renderQuickRoster();
  renderRosterPage();
  renderOnlineList();
  // Keep the status line of an open ProfileCard honest while it is on screen.
  if (window.ProfileCard) window.ProfileCard.syncPresence(users);
  if (window.updateDMListSidebar) updateDMListSidebar();
});

/* ============================================================
   CHAT POPUP
============================================================ */
$('btnOpenChat')?.addEventListener('click', () => {
  const s = getSession();
  const chatPopup = $('chatPopup');
  show(chatPopup);
  if (typeof window.bringChatPopupToFront === 'function') window.bringChatPopupToFront(chatPopup);

  // chatClosed marks the user offline, so announce the user again every
  // time the public chat is opened before rendering the online list.
  if (s) socket.emit("login", s);
  if (window.updateUIForSession) updateUIForSession();
  loadPublicMessages();
  renderOnlineList();
});
/* CLOSE CHATROOM → disconnect from online (but stay logged in) */
$('btnCloseChat')?.addEventListener('click', () => {
  const s = getSession();
  if (s) {
    socket.emit("chatClosed", { username: s.username });
    window.users = (window.users || []).filter(u => u.username !== s.username);
  }
  const onlineList = $('onlineList');
  if (onlineList) onlineList.innerHTML = '';
  hide($('chatPopup'));
});

$('btnMinimize')?.addEventListener('click', () => {
  const c = $('chatPopup');
  c.style.display = c.style.display === 'none' ? 'flex' : 'none';
});

/* ============================================================
   MARK OFFLINE ON TAB CLOSE (keep session for refresh)
============================================================ */
window.addEventListener("beforeunload", () => {
  const s = getSession();
  if (!s) return;
  // Mark offline but keep login session so refresh stays signed in
  socket.emit("chatClosed", { username: s.username });
});

/* ============================================================
   MESSAGE EDIT + REPLY (public chat & rooms)
============================================================ */
let publicReplyTo = null;
let roomReplyTo = null;

function setPublicReply(msg){
  if (!msg) return;
  publicReplyTo = {
    id: msg._id || msg.id || null,
    from: msg.from,
    display: msg.display || msg.from,
    text: msg.text || ""
  };
  const bar = $('publicReplyBar');
  if (bar) {
    const snippet = (publicReplyTo.text || "").slice(0, 80);
    bar.innerHTML = `↩ Replying to <b>@${escapeHtml(publicReplyTo.from)}</b>: ${escapeHtml(snippet)} <button type="button" class="reply-cancel" aria-label="Cancel reply">✕</button>`;
    bar.style.display = 'flex';
    bar.querySelector('.reply-cancel').onclick = clearPublicReply;
  }
  const input = $('publicMessage');
  if (input) input.focus();
}

function clearPublicReply(){
  publicReplyTo = null;
  const bar = $('publicReplyBar');
  if (bar) { bar.style.display = 'none'; bar.innerHTML = ''; }
}

function setRoomReply(msg){
  if (!msg) return;
  roomReplyTo = {
    id: msg._id || msg.id || null,
    from: msg.from,
    display: msg.display || msg.from,
    text: msg.text || ""
  };
  const bar = $('roomReplyBar');
  if (bar) {
    const snippet = (roomReplyTo.text || "").slice(0, 80);
    bar.innerHTML = `↩ Replying to <b>@${escapeHtml(roomReplyTo.from)}</b>: ${escapeHtml(snippet)} <button type="button" class="reply-cancel" aria-label="Cancel reply">✕</button>`;
    bar.style.display = 'flex';
    bar.querySelector('.reply-cancel').onclick = clearRoomReply;
  }
  const input = $('roomMessageInput');
  if (input) input.focus();
}

function clearRoomReply(){
  roomReplyTo = null;
  const bar = $('roomReplyBar');
  if (bar) { bar.style.display = 'none'; bar.innerHTML = ''; }
}

function markEdited(div){
  if (!div) return;
  const small = div.querySelector('.small');
  if (!small || small.querySelector('.edited-marker')) return;
  const marker = document.createElement('span');
  marker.className = 'edited-marker';
  marker.textContent = ' (edited)';
  small.appendChild(marker);
}

function startPublicEdit(div, msg){
  if (!isOwnMessage(msg)) return; // only the sender may edit
  const textEl = div.querySelector('.message-text');
  if (!textEl) return;
  const current = msg.text || '';

  const editor = document.createElement('div');
  editor.className = 'edit-box';
  editor.innerHTML = `
    <input type="text" class="edit-input" maxlength="500" value="${escapeHtml(current)}">
    <div class="edit-buttons">
      <button type="button" class="msg-action edit-save">Save</button>
      <button type="button" class="msg-action edit-cancel">Cancel</button>
    </div>
  `;
  textEl.style.display = 'none';
  textEl.insertAdjacentElement('afterend', editor);

  const input = editor.querySelector('.edit-input');
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);

  const save = () => {
    const newText = input.value.trim();
    if (!newText || newText === current) { cancel(); return; }
    const s = getSession();
    if (!s) { cancel(); return; }
    socket.emit('editPublicMessage', { id: div.dataset.id, from: s.username, text: newText });
    // Optimistic local update
    msg.text = newText;
    msg.edited = true;
    textEl.textContent = newText;
    markEdited(div);
    cancel();
  };
  const cancel = () => {
    editor.remove();
    textEl.style.display = '';
  };
  editor.querySelector('.edit-save').onclick = save;
  editor.querySelector('.edit-cancel').onclick = cancel;
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') save();
    if (e.key === 'Escape') cancel();
  });
}

function startRoomEdit(div, msg){
  if (!isOwnMessage(msg)) return; // only the sender may edit
  const textEl = div.querySelector('.message-text');
  if (!textEl) return;
  const current = msg.text || '';

  const editor = document.createElement('div');
  editor.className = 'edit-box';
  editor.innerHTML = `
    <input type="text" class="edit-input" maxlength="500" value="${escapeHtml(current)}">
    <div class="edit-buttons">
      <button type="button" class="msg-action edit-save">Save</button>
      <button type="button" class="msg-action edit-cancel">Cancel</button>
    </div>
  `;
  textEl.style.display = 'none';
  textEl.insertAdjacentElement('afterend', editor);

  const input = editor.querySelector('.edit-input');
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);

  const save = () => {
    const newText = input.value.trim();
    if (!newText || newText === current) { cancel(); return; }
    const s = getSession();
    if (!s) { cancel(); return; }
    socket.emit('editRoomMessage', { id: div.dataset.id, from: s.username, text: newText });
    msg.text = newText;
    msg.edited = true;
    textEl.textContent = newText;
    markEdited(div);
    cancel();
  };
  const cancel = () => {
    editor.remove();
    textEl.style.display = '';
  };
  editor.querySelector('.edit-save').onclick = save;
  editor.querySelector('.edit-cancel').onclick = cancel;
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') save();
    if (e.key === 'Escape') cancel();
  });
}

/* ============================================================
   PUBLIC CHAT — HISTORY
============================================================ */
let publicScrollBack = null;

async function loadPublicMessages(){
  const feed = $('publicFeed');
  if (!feed) return;

  feed.innerHTML = '';

  const res = await fetch('/api/public-messages');
  const data = await res.json();
  if (!data.ok) return;

  data.messages.forEach(m => appendPublicMessage(m, false));

  attachPublicScrollBack(feed, data);
}

/* The arena opens on the newest page; scrolling up now walks backwards through
   the archive a page at a time instead of stopping at message 200. */
function attachPublicScrollBack(feed, firstPage){
  if (publicScrollBack) {
    publicScrollBack.destroy();
    publicScrollBack = null;
  }
  if (!window.MCFScrollBack) return;

  publicScrollBack = MCFScrollBack.create({
    scroller: feed,
    ui: {
      bar: $('publicHistoryBar'),
      button: $('btnPublicOlder'),
      status: $('publicHistoryStatus')
    },
    load: async before => {
      const params = new URLSearchParams({ limit: '100' });
      if (before) params.set('before', before);
      const older = await fetch('/api/public-messages?' + params.toString());
      const payload = await older.json();
      if (!payload || !payload.ok) throw new Error('history_failed');
      return payload;
    },
    prepend: messages => {
      // One anchor, captured before anything is inserted, keeps the page in
      // chronological order: each older message goes in above the first message
      // that was already on screen.
      const anchor = feed.firstChild;
      messages.forEach(m => appendPublicMessage(m, false, anchor));
    }
  });

  publicScrollBack.reset({ oldest: firstPage.oldest, hasMore: firstPage.hasMore });
}

/* ============================================================
   PUBLIC CHAT — SEND
============================================================ */
$('sendPublic')?.addEventListener('click', sendPublicMessage);
$('publicMessage')?.addEventListener('keydown', e => {
  if (e.key === 'Enter') sendPublicMessage();
});

function sendPublicMessage(){
  const input = $('publicMessage');
  if (!input) return;

  const text = input.value.trim();
  if (!text) return;

  const s = getSession();
  if (!s) return;

  const replyTo = publicReplyTo;

  const deliver = outText => {
    const msg = {
      from: s.username,
      display: s.display || s.username,
      text: outText,
      time: new Date().toISOString(),
      replyTo
    };

    socket.emit('publicMessage', msg);

    // Instant local render
    appendPublicMessage(msg);
  };

  // Slash commands (/move, /help, ...) intercept the text bar;
  // see slash-commands.js (powered by the Hp dice-match endpoints).
  if (window.SlashCommands && window.SlashCommands.tryHandle(text, { kind: 'public', input, deliver })) {
    input.value = '';
    clearPublicReply();
    return;
  }

  deliver(text);

  input.value = '';
  clearPublicReply();
}

/* ============================================================
   PUBLIC CHAT — RECEIVE
============================================================ */
socket.on('publicMessage', msg => {
  const s = getSession();
  if (s && msg.from === s.username) {
    // Already rendered locally; attach the server-provided id so the
    // Edit/Reply buttons can reference this message.
    updateOwnPublicMessage(msg);
    return;
  }
  appendPublicMessage(msg);
});

// The server broadcasts back our own message including its real id.
// Find the freshly-rendered local copy and attach that id.
function updateOwnPublicMessage(msg){
  const feed = $('publicFeed');
  if (!feed || !msg) return;
  const rows = feed.querySelectorAll('.message-row.me');
  for (let i = rows.length - 1; i >= 0; i--) {
    if (!rows[i].dataset.id) {
      rows[i].dataset.id = msg._id;
      return;
    }
  }
}

// A public message was edited — update it in place on every client.
socket.on('publicMessageEdited', data => {
  const feed = $('publicFeed');
  if (!feed || !data) return;
  const rows = feed.querySelectorAll('.message-row');
  for (const r of rows) {
    if (r.dataset.id === String(data._id)) {
      const textEl = r.querySelector('.message-text');
      if (textEl) textEl.textContent = data.text;
      markEdited(r);
      break;
    }
  }
});

socket.on("externalPublicMessage", msg => {
  appendPublicMessage(msg);
});

/* ============================================================
   PUBLIC CHAT — RENDER MESSAGE
============================================================ */
function appendPublicMessage(msg, playSound = true, before = null){
  const feed = $('publicFeed');
  if (!feed) return;

  const s = getSession();
  const isMine = isOwnMessage(msg);
  const user = (window.users || []).find(u => u.username === msg.from);
  const avatar = renderMessageAvatar(
    msg.from,
    msg.display,
    msg.avatar || user?.imageUrl
  );

  const div = document.createElement('div');
  div.className = 'message-row ' + (isMine ? 'me' : '');
  if (msg._id) div.dataset.id = msg._id;
  if (msg.generatedMedia) div.dataset.generatedMedia = '1';
  if (msg.time) div.dataset.time = String(new Date(msg.time).getTime());

  const imageHtml = msg.imageUrl
    ? `<img src="${escapeHtml(chatImgSrc(msg.imageUrl))}" class="chat-image" style="max-width:220px;border-radius:8px;margin-top:6px;cursor:pointer" data-url="${escapeHtml(msg.imageUrl)}">`
    : '';
  const clipHtml = chatClipHtml(msg);

  const replyHtml = msg.replyTo
    ? `<div class="reply-preview">↩ <b>@${escapeHtml(msg.replyTo.display || msg.replyTo.from || '')}</b> — ${escapeHtml((msg.replyTo.text || '').slice(0, 80))}</div>`
    : '';

  const editedHtml = msg.edited ? `<span class="edited-marker"> (edited)</span>` : '';

  div.innerHTML = `
    <div class="message-avatar">${avatar}</div>
    <div class="message">
      <div style="font-weight:700; color:${user?.color || '#7fd8ff'}">
        ${escapeHtml(msg.display || msg.from || '')}
        <span class="small" style="color:${user?.color || '#7fd8ff'}">
          @${escapeHtml(msg.from || '')} • ${new Date(msg.time).toLocaleTimeString()}${editedHtml}
        </span>
      </div>
      ${replyHtml}
      ${msg.text ? `<div class="message-text">${escapeHtml(msg.text)}</div>` : ''}
      ${imageHtml}
      ${clipHtml}
      <div class="message-actions">
        <button type="button" class="msg-action action-reply">Reply</button>
        ${isMine && msg.text ? `<button type="button" class="msg-action action-edit">Edit</button>` : ''}
      </div>
    </div>
  `;

  div.querySelectorAll('.chat-image').forEach(img => {
    img.addEventListener('click', () => window.open(img.dataset.url, '_blank'));
  });
  bindChatClipClicks(div);

  div.querySelector('.action-reply')?.addEventListener('click', () => setPublicReply(msg));
  div.querySelector('.action-edit')?.addEventListener('click', () => {
    if (!isOwnMessage(msg)) return; // only the sender may edit
    if (!div.dataset.id) return; // server id not attached yet
    startPublicEdit(div, msg);
  });

  if (before) {
    // Scroll-back: slot an older message in above what is already rendered and
    // leave the reader's position alone — jumping to the bottom here would make
    // every page of history unreadable.
    feed.insertBefore(div, before);
  } else {
    feed.appendChild(div);
    scrollChatToBottom(feed);
  }

  // Play the new-message sound only for incoming messages from others
  // (never for your own messages or when loading message history).
  if (playSound && (!s || msg.from !== s.username)) playPublicMessageSound();
}

/* ============================================================
   ROOMS — JOIN / SEND / RECEIVE
============================================================ */
function joinRoom(room){
  socket.emit('joinRoom', { room });
}

function sendRoomMessage(room, text){
  const s = getSession();
  if (!s) return;

  socket.emit('roomMessage', {
    room,
    from: s.username,
    display: s.display || s.username,
    text,
    time: new Date().toISOString(),
    replyTo: roomReplyTo
  });
  // Server will broadcast back (including to sender) after translate/save
  clearRoomReply();
}

socket.on('roomHistory', ({ room, history }) => {
  const feed = $('roomFeed');
  if (!feed) return;

  feed.innerHTML = '';
  history.forEach(m => appendRoomMessage(m));
});

socket.on('roomMessage', msg => {
  const roomChat = $('roomChatPopup');
  const currentRoom = roomChat?.dataset.room;
  const s = getSession();

  if (msg.room !== currentRoom) {
    // Don't badge our own outbound messages when room isn't focused, and never
    // badge join/leave system notices — or anything from a muted room.
    const roomMuted = !!(window.MCFPreferences && window.MCFPreferences.isRoomMuted(msg.room));
    if (!roomMuted && msg.type !== 'system' && (!s || msg.from !== s.username)) {
      if (typeof incrementRoomUnread === 'function') incrementRoomUnread(msg.room);
      if (typeof updateRoomsSidebarBadges === 'function') updateRoomsSidebarBadges();
    }
    return;
  }

  appendRoomMessage(msg);
});


function appendRoomMessage(msg){
  const feed = $('roomFeed');
  if (!feed) return;

  // Join/leave system notices render as a centered muted line instead of a
  // chat bubble (no avatar, no author, no reply/edit actions).
  if (msg.type === 'system') {
    const div = document.createElement('div');
    div.className = 'message-row room-system';
    div.innerHTML = `<div class="room-system-msg">${escapeHtml(msg.text || '')}</div>`;
    feed.appendChild(div);
    scrollChatToBottom(feed);
    return;
  }

  const s = getSession();
  const isMine = isOwnMessage(msg);
  const user = (window.users || []).find(u => u.username === msg.from);
  const avatar = renderMessageAvatar(msg.from, msg.display, user?.imageUrl || msg.avatar);

  const div = document.createElement('div');
  div.className = 'message-row';
  if (msg._id) div.dataset.id = msg._id;
  if (msg.generatedMedia) div.dataset.generatedMedia = '1';
  if (msg.time) div.dataset.time = String(new Date(msg.time).getTime());

  const textHtml = msg.text ? `<div class="message-text">${escapeHtml(msg.text)}</div>` : '';
  const imageHtml = msg.imageUrl
    ? `<img src="${chatImgSrc(msg.imageUrl)}" class="chat-image" style="max-width:220px;border-radius:8px;margin-top:6px;cursor:pointer" data-url="${msg.imageUrl}">`
    : '';
  // GIF / short video clips attached to the message (served from /clips)
  const clipHtml = chatClipHtml(msg);

  const replyHtml = msg.replyTo
    ? `<div class="reply-preview">↩ <b>@${escapeHtml(msg.replyTo.display || msg.replyTo.from || '')}</b> — ${escapeHtml((msg.replyTo.text || '').slice(0, 80))}</div>`
    : '';

  const editedHtml = msg.edited ? `<span class="edited-marker"> (edited)</span>` : '';

  div.innerHTML = `
    <div class="message-avatar">${avatar}</div>
    <div class="message">
      <div style="font-weight:700; color:${user?.color || '#7fd8ff'}">
        ${escapeHtml(msg.display || msg.from || '')}
        <span class="small" style="color:${user?.color || '#7fd8ff'}">
          @${escapeHtml(msg.from || '')} • ${new Date(msg.time).toLocaleTimeString()}${editedHtml}
        </span>
      </div>
      ${replyHtml}
      ${textHtml}
      ${imageHtml}
      ${clipHtml}
      <div class="message-actions">
        <button type="button" class="msg-action action-reply">Reply</button>
        ${isMine && msg.text ? `<button type="button" class="msg-action action-edit">Edit</button>` : ''}
      </div>
    </div>
  `;

  div.querySelectorAll('.chat-image').forEach(img => {
    img.addEventListener('click', () => window.open(img.dataset.url, '_blank'));
  });

  // GIF clips open full-size in a new tab; videos use their inline controls.
  bindChatClipClicks(div);

  div.querySelector('.action-reply')?.addEventListener('click', () => setRoomReply(msg));
  div.querySelector('.action-edit')?.addEventListener('click', () => {
    if (!isOwnMessage(msg)) return; // only the sender may edit
    if (!div.dataset.id) return;
    startRoomEdit(div, msg);
  });

  feed.appendChild(div);
  scrollChatToBottom(feed);
}

// A room message was edited — update it in place on every client.
socket.on('roomMessageEdited', data => {
  const feed = $('roomFeed');
  if (!feed || !data) return;
  const rows = feed.querySelectorAll('.message-row');
  for (const r of rows) {
    if (r.dataset.id === String(data._id)) {
      const textEl = r.querySelector('.message-text');
      if (textEl) textEl.textContent = data.text;
      markEdited(r);
      break;
    }
  }
});

document.getElementById("roomImageBtn")?.addEventListener("click", () => {
  document.getElementById("roomImageInput").click();
});

document.getElementById("roomImageInput")?.addEventListener("change", e => {
  const file = e.target.files[0];
  if (file) uploadRoomImage(file);
  e.target.value = "";
});

async function uploadRoomImage(file) {
  const data = await uploadImageToServer(file);

  if (!data.ok) {
    alert("Image upload failed");
    return;
  }

  const s = getSession();
  const room = document.getElementById("roomChatPopup")?.dataset.room;
  if (!s || !room) return;

  socket.emit("roomMessage", {
    room,
    from: s.username,
    display: s.display || s.username,
    imageUrl: data.imageUrl
  });
}

document.getElementById("roomClipBtn")?.addEventListener("click", () => {
  document.getElementById("roomClipInput").click();
});

document.getElementById("roomClipInput")?.addEventListener("change", e => {
  const file = e.target.files[0];
  e.target.value = "";
  if (file) uploadRoomClip(file);
});

// Send a GIF / short video clip to the currently open room.
async function uploadRoomClip(file) {
  if (!isClipFile(file)) {
    alert("Only GIF, MP4 and WebM clips are supported");
    return;
  }

  const btn = document.getElementById("roomClipBtn");
  const s = getSession();
  const room = document.getElementById("roomChatPopup")?.dataset.room;
  if (!s || !room) return;

  if (btn) { btn.disabled = true; btn.textContent = "…"; }
  try {
    const data = await uploadClipToServer(file);

    if (!data.ok) {
      alert(data.error === "file_too_large"
        ? "Clip is too large (max 25 MB for GIFs, 50 MB for videos)"
        : "Clip upload failed");
      return;
    }

    socket.emit("roomMessage", {
      room,
      from: s.username,
      display: s.display || s.username,
      clipUrl: data.clipUrl,
      clipType: data.clipType
    });
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "🎬"; }
  }
}

/* ============================================================
   PRIVATE MESSAGING HOOK
   (pm.js provides the real openPrivateWindow implementation)
============================================================ */
if (typeof window.openPrivateWindow !== 'function') {
  window.openPrivateWindow = function(username) {
    console.warn('PM module not loaded; cannot open chat with', username);
  };
}
// Local alias so roster/online list handlers work either way
function openPrivateWindow(username) {
  return window.openPrivateWindow(username);
}

makeDraggable($('chatPopup'));
makeDraggable($('roomChatPopup'));

function makeDraggable(el) {
  if (!el) return;
  let offsetX = 0, offsetY = 0, isDown = false;

  el.addEventListener('mousedown', (e) => {
    if (typeof window.bringChatPopupToFront === 'function') {
      window.bringChatPopupToFront(el);
    }
    if (window.matchMedia && window.matchMedia('(max-width: 768px)').matches) return;
    if (e.target.closest('.message') || e.target.closest('input') || e.target.closest('textarea') || e.target.closest('button')) return;

    const rect = el.getBoundingClientRect();
    if (!el.style.left || el.style.left === 'auto') {
      el.style.left = rect.left + "px";
      el.style.top = rect.top + "px";
      el.style.right = "auto";
      el.style.bottom = "auto";
    }

    isDown = true;
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;
    el.style.transition = "none";
  });

  document.addEventListener('mouseup', () => {
    if (!isDown) return;
    isDown = false;
    el.style.transition = "";
  });

  document.addEventListener('mousemove', (e) => {
    if (!isDown) return;
    const maxLeft = Math.max(0, window.innerWidth - el.offsetWidth);
    const maxTop = Math.max(0, window.innerHeight - el.offsetHeight);
    const newLeft = Math.max(0, Math.min(e.clientX - offsetX, maxLeft));
    const newTop = Math.max(0, Math.min(e.clientY - offsetY, maxTop));
    el.style.left = newLeft + "px";
    el.style.top = newTop + "px";
  });
}

$('createRoomBtn')?.addEventListener('click', () => {
  const name = prompt("Enter room name:");
  if (!name) return;

  const isPrivate = confirm("Make this a PRIVATE room?");

  socket.emit("createRoom", {
    name,
    private: isPrivate
  });
});

socket.on("roomsList", rooms => {
  window.rooms = rooms;
  renderRoomsSidebar();
});


function renderRoomsSidebar() {
  const list = $('roomsList');
  const sort = $('roomSort')?.value || 'newest';
  const s = getSession();
  if (!list) return;
  list.innerHTML = "";

  let rooms = [...(window.rooms || [])];

  // FILTER PRIVATE ROOMS
  rooms = rooms.filter(r => {
    if (!r.private) return true;
    if (r.owner?.toLowerCase() === s?.username?.toLowerCase()) return true;
    if (r.invitedUsers?.includes(s?.username)) return true;
    return false;
  });

  // SORTING
  if (sort === "newest") rooms.sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt));
  if (sort === "oldest") rooms.sort((a,b)=>new Date(a.createdAt)-new Date(b.createdAt));
  if (sort === "az") rooms.sort((a,b)=>a.name.localeCompare(b.name));
  if (sort === "za") rooms.sort((a,b)=>b.name.localeCompare(a.name));

  // RENDER ROOMS
  rooms.forEach(room => {
    const div = document.createElement("div");
    div.className = "room-item";

    // The unread pill has to be part of the row for updateRoomsSidebarBadges()
    // to have anything to paint — the id was looked up but never rendered, so
    // room counts silently never appeared. It starts hidden and is filled in
    // from localStorage at the end of this function.
    div.innerHTML = `
      <span class="room-name">${room.private ? "🔒 " : ""}${escapeHtml(room.name)}</span>
      <span class="dm-unread-badge" id="roomBadge_${room._id}" style="display:none"></span>
    `;

    // CLICK TO OPEN ROOM CHAT
    div.addEventListener("click", () => {
      openRoomPopup(room._id, room.name);
    });

    // ⭐ INVITE BUTTON FOR OWNER ONLY
    if (room.owner?.toLowerCase() === s?.username?.toLowerCase()) {
      const inviteBtn = document.createElement("button");
      inviteBtn.className = "ghost small-btn";
      inviteBtn.textContent = "Invite";

      inviteBtn.addEventListener("click", (e) => {
        e.stopPropagation(); // prevent joinRoom()
        const username = prompt("Enter username to invite:");
        if (!username) return;

        socket.emit("inviteToRoom", {
          roomId: room._id,
          username
        });
      });

      div.appendChild(inviteBtn);
    }

    list.appendChild(div);
  });

  // A re-render throws away every row (new rooms list, sort change), so the
  // counts have to be repainted here or they disappear until the next room
  // message happens to arrive.
  updateRoomsSidebarBadges();
}

$('roomSort')?.addEventListener('change', renderRoomsSidebar);
socket.on("roomJoinDenied", ({ room, reason } = {}) => {
  const popup = $('roomChatPopup');
  if (popup && String(popup.dataset.room) === String(room)) {
    popup.dataset.room = '';
    popup.style.display = 'none';
    renderRoomMembers([]);
  }
  alert(reason === 'room_not_found'
    ? 'This room is no longer available.'
    : 'You are not invited to this private room.');
});

socket.on("roomInvited", ({ roomId, roomName }) => {
  alert(`You have been invited to join the private room: ${roomName}`);
});
// OPEN TOS
$('btnTOS')?.addEventListener('click', () => {
  show($('modalTOS'));
});

// CLOSE TOS
$('closeTOS')?.addEventListener('click', () => {
  hide($('modalTOS'));
});

// open rules
$('btnRules')?.addEventListener('click', () => {
  show($('modalRules'));
});

// CLOSE rules
$('closeRules')?.addEventListener('click', () => {
  hide($('modalRules'));
});
$('openSupport')?.addEventListener('click', () => {
  show($('supportPopup'));
});

// CLOSE rules
$('closeSupport')?.addEventListener('click', () => {
  hide($('supportPopup'));
});
// OPEN PRIVACY
$('btnPrivacy')?.addEventListener('click', () => {
  show($('modalPrivacy'));
});

function updateRoomsSidebarBadges() {
  const unread = getRoomUnread();

  // Walk the rooms rather than only the unread entries: opening a room clears
  // its count, and that row still has a badge that needs taking back off.
  // Rows for rooms not rendered (private, filtered out) simply have no element.
  (window.rooms || []).forEach(room => {
    const badge = $('roomBadge_' + room._id);
    if (!badge) return;

    const count = Number(unread[room._id]) || 0;
    if (!count) {
      badge.textContent = "";
      badge.style.display = "none";
      return;
    }

    badge.textContent = count > 99 ? "99+" : String(count);
    badge.style.display = "inline-block";
  });
}


// CLOSE PRIVACY
$('closePrivacy')?.addEventListener('click', () => {
  hide($('modalPrivacy'));
});

function openRoomPopup(roomId, roomName) {
  const popup = $('roomChatPopup');
  const title = $('roomChatTitle');
  if (!popup || !title) return;

  const roomsPopup = $('roomsSidebar');
  if (roomsPopup) roomsPopup.style.display = 'none';
  
  title.textContent = roomName;

  // Never carry members from a previously open room into this one.
  renderRoomMembers([]);
  popup.dataset.room = roomId;
  popup.style.display = 'flex';
  if (typeof window.bringChatPopupToFront === 'function') window.bringChatPopupToFront(popup);

  clearRoomUnread(roomId);
  updateRoomsSidebarBadges();

  socket.emit("joinRoom", { room: roomId });

  // Request member list refresh after the join has reached the server.
  setTimeout(() => {
    const currentRoom = $('roomChatPopup')?.dataset.room;
    if (String(currentRoom) !== String(roomId)) return;
    socket.emit("requestRoomMembers", { room: roomId });
  }, 200);
}

socket.on("requestRoomMembers", ({ room }) => {
  updateRoomMembers(room);
});


$('roomSendBtn')?.addEventListener('click', () => {
  const room = $('roomChatPopup')?.dataset.room;
  const input = $('roomMessageInput');
  if (!input || !room) return;

  const text = input.value.trim();
  if (!text) return;

  // Slash commands (/create-game, /move, ...) intercept the text
  // bar; see slash-commands.js (powered by the Hp dice-match endpoints).
  if (window.SlashCommands && window.SlashCommands.tryHandle(text, {
    kind: 'room',
    room,
    input,
    deliver: out => sendRoomMessage(room, out)
  })) {
    input.value = '';
    return;
  }

  sendRoomMessage(room, text);
  input.value = '';
});

$('closeRoomChat')?.addEventListener('click', () => {
  const popup = $('roomChatPopup');
  const room = popup?.dataset.room;

  if (room) socket.emit("leaveRoom", { room });
  if (popup) {
    popup.dataset.room = '';
    popup.style.display = 'none';
  }
  // Clear the local list immediately; the server also removes this socket
  // from the room and refreshes the remaining members.
  renderRoomMembers([]);
});


let roomTypingTimeout;

$('roomMessageInput')?.addEventListener("input", () => {
  const room = $('roomChatPopup')?.dataset.room;
  const s = getSession();
  if (!room || !s) return;

  socket.emit("typingRoom", { room, from: s.username });

  clearTimeout(roomTypingTimeout);
  roomTypingTimeout = setTimeout(() => {
    socket.emit("stopTypingRoom", { room, from: s.username });
  }, 1200);
});

socket.on("typingRoom", ({ from, room }) => {
  const roomChat = $('roomChatPopup');
  const current = roomChat?.dataset.room;
  if (current !== room) return;

  const el = $('roomTyping');
  if (el) {
    el.textContent = `${from} is typing...`;
    el.style.display = "block";
  }
});

socket.on("stopTypingRoom", ({ from, room }) => {
  const roomChat = $('roomChatPopup');
  const current = roomChat?.dataset.room;
  if (current !== room) return;

  const el = $('roomTyping');
  if (el) el.style.display = "none";
});

function renderRoomMembers(members) {
  const list = $('roomMembersList');
  if (!list) return;

  list.innerHTML = "";

  members.forEach(m => {
    const div = document.createElement("div");
    div.className = "room-member";

    const avatar = m.imageUrl
      ? `<img src="${chatImgSrc(m.imageUrl)}" style="width:32px;height:32px;border-radius:50%">`
      : `<div class="avatar-fallback" style="width:32px;height:32px">${m.display[0]}</div>`;

    div.innerHTML = `
      ${avatar}
      <div style="flex:1">
        <div style="font-weight:700">${m.display}</div>
        <div class="small">@${m.username}</div>
      </div>
      <div class="room-member-status ${m.online ? "online" : "offline"}"></div>
    `;

    list.appendChild(div);
  });
}

socket.on("roomMembers", members => {
  renderRoomMembers(members);
});

document.getElementById("srType")?.addEventListener("change", () => {
  const type = document.getElementById("srType").value;
  const section = document.getElementById("srUserSection");
  if (section) {
    section.style.display = type === "user" ? "block" : "none";
  }
});

document.getElementById("srSubmit")?.addEventListener("click", async () => {
  const me = getSession();
  if (!me) return alert("You must be logged in.");

  const type = document.getElementById("srType").value;
  const user = document.getElementById("srUser").value;
  const where = document.getElementById("srWhere").value;
  const when = document.getElementById("srWhen").value;
  const info = document.getElementById("srInfo").value;

  const payload = {
    from: me.username,
    to: "Administrator",
    text: `
Support Report
Type: ${type}
User: ${user || "N/A"}
Where: ${where}
When: ${when}
Info: ${info}
    `.trim()
  };

  await fetch("/api/send-dm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  alert("Report submitted.");
  const popup = $('supportPopup');
  if (popup) hide(popup);
});
