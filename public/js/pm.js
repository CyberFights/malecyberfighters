/* Use the shared direct-first image loader. If a browser blocks an ImgBB /
 * Discord image, image-proxy.js retries it once through the same-origin proxy.
 * Falls back to the raw URL if that helper has not loaded. */
function pmImgSrc(value) {
  if (typeof window !== 'undefined' && typeof window.imgSrc === 'function') return window.imgSrc(value);
  return value == null ? '' : String(value);
}

/* ============================================================
   MOVABLE DM POPUPS (desktop only) + Z-INDEX stacking
============================================================ */
let pmZIndexCounter = 1050;

function bringPmToFront(win) {
  if (!win) return;
  pmZIndexCounter += 1;
  win.style.zIndex = String(pmZIndexCounter);
}

function makePmWindowDraggable(pmWindow) {
  if (!pmWindow) return;
  const header = pmWindow.querySelector('.pm-header');
  if (!header) return;

  let isDragging = false;
  let startX = 0, startY = 0;
  let initialLeft = 0, initialTop = 0;

  // Bring to front when clicking anywhere in the window
  pmWindow.addEventListener('mousedown', () => bringPmToFront(pmWindow));

  header.addEventListener('mousedown', (e) => {
    // Desktop only
    if (window.matchMedia && window.matchMedia('(max-width: 768px)').matches) return;
    if (e.target.closest('button')) return;

    isDragging = true;
    bringPmToFront(pmWindow);

    const rect = pmWindow.getBoundingClientRect();

    // Convert from right/bottom anchored to left/top so dragging works
    if (!pmWindow.style.left || pmWindow.style.left === 'auto' || pmWindow.style.left === '') {
      pmWindow.style.left = rect.left + 'px';
      pmWindow.style.top = rect.top + 'px';
      pmWindow.style.right = 'auto';
      pmWindow.style.bottom = 'auto';
    }

    initialLeft = rect.left;
    initialTop = rect.top;
    startX = e.clientX;
    startY = e.clientY;

    pmWindow.classList.add('pm-dragging');
    pmWindow.style.transition = 'none';
    e.preventDefault();
  });

  const onMouseMove = (e) => {
    if (!isDragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    let newLeft = initialLeft + dx;
    let newTop = initialTop + dy;

    const maxLeft = window.innerWidth - pmWindow.offsetWidth;
    const maxTop = window.innerHeight - pmWindow.offsetHeight;

    newLeft = Math.max(0, Math.min(newLeft, Math.max(0, maxLeft)));
    newTop = Math.max(0, Math.min(newTop, Math.max(0, maxTop)));

    pmWindow.style.left = newLeft + 'px';
    pmWindow.style.top = newTop + 'px';
  };

  const onMouseUp = () => {
    if (!isDragging) return;
    isDragging = false;
    pmWindow.classList.remove('pm-dragging');
    pmWindow.style.transition = '';
  };

  document.addEventListener('mousemove', onMouseMove);
  document.addEventListener('mouseup', onMouseUp);
}

/* ============================================================
   SERVER-SYNCED DM SYSTEM (MongoDB + Translation + Images)
============================================================ */

async function loadDMHistory(a, b, opts) {
  const payload = { a, b };
  // `before` is the oldest timestamp already on screen: the server returns the
  // page immediately preceding it, which is what scrolling up asks for.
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

/* ---------- SCROLL-BACK ----------
   One controller per open window, keyed by partner. The shared paging logic
   (cursor, in-flight guard, end of history, holding the reader's place) lives
   in /js/scroll-back.js so the arena feed and DMs behave the same way. */
const pmScrollBacks = new Map();

function attachPmScrollBack(targetUsername, firstPage) {
  const body = document.getElementById("pmBody_" + targetUsername);
  if (!body || !window.MCFScrollBack) return;

  destroyPmScrollBack(targetUsername);

  const controller = MCFScrollBack.create({
    scroller: body,
    ui: {
      bar: document.getElementById("pmHistoryBar_" + targetUsername),
      button: document.getElementById("pmOlder_" + targetUsername),
      status: document.getElementById("pmHistoryStatus_" + targetUsername)
    },
    load: async before => {
      const me = getSession();
      if (!me) throw new Error("signed_out");
      return loadDMHistory(me.username, targetUsername, { before, limit: 100 });
    },
    prepend: messages => {
      // A new message rebuilds this window from body._history, so the page just
      // loaded has to be folded into it or it would vanish on the next render.
      body._history = [...messages, ...(body._history || [])];
      renderPMHistory(targetUsername, messages, { prepend: true });
    }
  });

  controller.reset({ oldest: firstPage.oldest, hasMore: firstPage.hasMore });
  pmScrollBacks.set(targetUsername, controller);
}

function destroyPmScrollBack(targetUsername) {
  const existing = pmScrollBacks.get(targetUsername);
  if (existing) {
    existing.destroy();
    pmScrollBacks.delete(targetUsername);
  }
}

/* ---------- Upload Image Using FormData (matches your server) ---------- */

async function uploadImageToServer(file) {
  const form = new FormData();
  form.append("image", file); // MUST be "image" to match multer.single('image')

  const res = await fetch("/api/upload-image", {
    method: "POST",
    body: form
  });

  return await res.json(); // { ok:true, url:"..." }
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

// Upload a GIF / short video and send it as a DM clip message.
async function uploadDMClip(targetUsername, file) {
  if (!isClipFile(file)) {
    alert("Only GIF, MP4 and WebM clips are supported");
    return;
  }

  const s = getSession();
  if (!s) return;

  const btn = document.getElementById("pmClipBtn_" + targetUsername);
  if (btn) { btn.disabled = true; btn.textContent = "…"; }
  try {
    const data = await uploadClipToServer(file);

    if (!data.ok) {
      alert(data.error === "file_too_large"
        ? "Clip is too large (max 25 MB for GIFs, 50 MB for videos)"
        : "Clip upload failed");
      return;
    }

    socket.emit("privateMessage", {
      from: s.username,
      to: targetUsername,
      clipUrl: data.clipUrl,
      clipType: data.clipType
    });
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "🎬"; }
  }
}

/* ---------- Open DM Window ---------- */

const pmDrafts = new Map();
if (typeof window !== "undefined") window.activeDmPartner = window.activeDmPartner || null;

function closeActiveDMChat() {
  const chatPane = document.getElementById("dmChatPane");
  if (!chatPane) return;

  chatPane.querySelectorAll(".pm-window").forEach(win => {
    const partner = win.id.startsWith("pmWindow_") ? win.id.slice("pmWindow_".length) : null;
    if (partner) {
      const input = document.getElementById("pmInput_" + partner);
      if (input) {
        if (input.value) pmDrafts.set(partner, input.value);
        else pmDrafts.delete(partner);
      }
      destroyPmScrollBack(partner);
    }
    win.remove();
  });

  window.activeDmPartner = null;
  if (typeof window.syncActiveDMListItem === "function") window.syncActiveDMListItem(null);

  const emptyState = document.getElementById("dmEmptyState");
  if (emptyState) emptyState.style.display = "flex";
}

window.closeActiveDMChat = closeActiveDMChat;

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

  // Get the profile card / roster / rooms out of the way so the DM view
  // is not hidden behind them.
  if (typeof window.closeUserBrowsingPopups === "function") window.closeUserBrowsingPopups();

  const dmSidebar = document.getElementById("dmSidebar");
  const dmChatPane = document.getElementById("dmChatPane");
  const isCombined = !!(dmSidebar && dmChatPane);

  if (isCombined) {
    dmSidebar.style.display = "flex";
    if (typeof window.bringChatPopupToFront === "function") window.bringChatPopupToFront(dmSidebar);
    const emptyState = document.getElementById("dmEmptyState");
    if (emptyState) emptyState.style.display = "none";
  }

  const existing = document.getElementById("pmWindow_" + targetUsername);
  if (existing && (!isCombined || dmChatPane.contains(existing))) {
    existing.style.display = "flex";
    if (!isCombined) bringPmToFront(existing);
    window.activeDmPartner = targetUsername;
    if (typeof window.syncActiveDMListItem === "function") window.syncActiveDMListItem(targetUsername);
    clearUnread(targetUsername);
    markConversationRead(targetUsername);
    if (window.updateDMListSidebar) updateDMListSidebar();
    updateDMBadge();
    const existingInput = document.getElementById("pmInput_" + targetUsername);
    if (existingInput && isCombined) {
      try { existingInput.focus({ preventScroll: true }); } catch (e) {}
    }
    return;
  }

  if (isCombined) {
    // Switching conversations in the split DM pane replaces the right-side chat
    // while keeping the DM list visible on the left.
    dmChatPane.querySelectorAll(".pm-window").forEach(win => {
      const prevPartner = win.id.startsWith("pmWindow_") ? win.id.slice("pmWindow_".length) : null;
      if (prevPartner) {
        const prevInput = document.getElementById("pmInput_" + prevPartner);
        if (prevInput) {
          if (prevInput.value) pmDrafts.set(prevPartner, prevInput.value);
          else pmDrafts.delete(prevPartner);
        }
        destroyPmScrollBack(prevPartner);
      }
      win.remove();
    });
    window.activeDmPartner = targetUsername;
    if (typeof window.syncActiveDMListItem === "function") window.syncActiveDMListItem(targetUsername);
  }

  const pmWindow = document.createElement("div");
  pmWindow.className = "pm-window";
  pmWindow.id = "pmWindow_" + targetUsername;

  // Cascade offset when multiple standalone DM popups are open (desktop only)
  if (!isCombined) {
    const openCount = document.querySelectorAll('.pm-window').length;
    if (openCount > 0 && window.innerWidth > 768) {
      const offset = (openCount % 6) * 28;
      pmWindow.dataset.cascadeOffset = String(offset);
    }
  }

  pmWindow.innerHTML = `
    <div class="pm-header">
      <div class="pm-header-main">
        <div class="pm-header-user">
          <div class="avatar" style="width:36px;height:36px">${targetUsername[0].toUpperCase()}</div>
          <div class="pm-header-id">
            <div class="pm-header-name">${targetUsername}</div>
            <div class="small">@${targetUsername}</div>
          </div>
        </div>
        <button class="small-btn pm-close" type="button" aria-label="Close">X</button>
      </div>
      <div class="pm-header-actions">
        <button class="small-btn pm-call" type="button" title="Audio call" aria-label="Audio call">☎ Call</button>
        <button class="small-btn pm-story" type="button">Story</button>
        <button class="small-btn pm-clear" type="button">Clear</button>
      </div>
    </div>

    <div class="history-bar pm-history-bar" id="pmHistoryBar_${targetUsername}" hidden>
      <button class="ghost small-btn" type="button" id="pmOlder_${targetUsername}">Load earlier messages</button>
      <span class="history-status small muted" id="pmHistoryStatus_${targetUsername}"></span>
    </div>

    <div class="pm-body" id="pmBody_${targetUsername}"></div>

    <div class="pm-input">
      <input id="pmInput_${targetUsername}" type="text" placeholder="Message ${targetUsername}" aria-label="Write a direct message" enterkeyhint="send">
      <button class="small-btn" id="pmSend_${targetUsername}" type="button">Send</button>
      <button class="small-btn pm-call" type="button" title="Audio call" aria-label="Audio call">☎</button>
      <input type="file" id="pmImage_${targetUsername}" accept="image/*" style="display:none">
      <button class="small-btn" id="pmImageBtn_${targetUsername}" type="button" title="Send image" aria-label="Send image">📷</button>
      <input type="file" id="pmClip_${targetUsername}" accept="image/gif,video/mp4,video/webm" style="display:none">
      <button class="small-btn" id="pmClipBtn_${targetUsername}" type="button" title="Send GIF or short video" aria-label="Send GIF or short video">🎬</button>
      <button class="small-btn emoji-btn" id="pmEmojiBtn_${targetUsername}" type="button" data-emoji-btn title="Insert emoji" aria-label="Insert emoji">😊</button>
    </div>
  `;

  if (isCombined) {
    dmChatPane.appendChild(pmWindow);
    const input = document.getElementById("pmInput_" + targetUsername);
    if (input && pmDrafts.has(targetUsername)) {
      input.value = pmDrafts.get(targetUsername);
    }
  } else {
    document.body.appendChild(pmWindow);

    // Make movable (desktop only) and bring to front
    bringPmToFront(pmWindow);
    makePmWindowDraggable(pmWindow);

    // Apply cascade offset visually after first layout (desktop only)
    if (pmWindow.dataset.cascadeOffset && window.innerWidth > 768) {
      const offset = parseInt(pmWindow.dataset.cascadeOffset, 10) || 0;
      // Convert right/bottom to left/top for offset handling
      requestAnimationFrame(() => {
        const rect = pmWindow.getBoundingClientRect();
        // Only apply if still anchored to right/bottom (not yet dragged)
        if (pmWindow.style.right !== 'auto') {
          const newLeft = Math.max(0, rect.left - offset);
          const newTop = Math.max(0, rect.top - offset);
          pmWindow.style.left = newLeft + 'px';
          pmWindow.style.top = newTop + 'px';
          pmWindow.style.right = 'auto';
          pmWindow.style.bottom = 'auto';
          pmWindow.style.transform = '';
        }
      });
    }
  }

  const typing = document.createElement("div");
  typing.id = "pmTyping_" + targetUsername;
  typing.className = "small muted";
  typing.style.display = "none";
  typing.textContent = `${targetUsername} is typing...`;
  pmWindow.querySelector(".pm-body").appendChild(typing);

  pmWindow.querySelector(".pm-close").addEventListener("click", () => {
    if (isCombined) {
      closeActiveDMChat();
    } else {
      destroyPmScrollBack(targetUsername);
      pmWindow.remove();
    }
  });

  pmWindow.querySelector(".pm-clear").addEventListener("click", async () => {
    if (!confirm("Clear this DM history?")) return;

    await fetch("/api/dm/clear", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ a: s.username, b: targetUsername })
    });

    clearUnread(targetUsername);
    markConversationRead(targetUsername);
    renderPMHistory(targetUsername, []);
    // The server has nothing left to page through either.
    destroyPmScrollBack(targetUsername);
    const body = document.getElementById("pmBody_" + targetUsername);
    if (body) body._history = [];
    if (window.updateDMListSidebar) updateDMListSidebar();
  });

  let typingTimeout;

  document
    .getElementById("pmInput_" + targetUsername)
    .addEventListener("input", () => {
      socket.emit("typingDM", {
        from: s.username,
        to: targetUsername
      });

      clearTimeout(typingTimeout);
      typingTimeout = setTimeout(() => {
        socket.emit("stopTypingDM", {
          from: s.username,
          to: targetUsername
        });
      }, 1200);
    });

  document
    .getElementById("pmSend_" + targetUsername)
    .addEventListener("click", () => sendPM(targetUsername));

  document
    .getElementById("pmInput_" + targetUsername)
    .addEventListener("keydown", e => {
      if (e.key === "Enter") sendPM(targetUsername);
    });
  pmWindow.querySelectorAll(".pm-call").forEach(btn => {
    btn.addEventListener("click", () => {
      if (typeof window.startAudioCall === "function") window.startAudioCall(targetUsername);
    });
  });

pmWindow.querySelector(".pm-story").addEventListener("click", () => {
  openStoryPopup(targetUsername);
});

  /* ---------- DM Image Upload Buttons (now correct) ---------- */

  document
    .getElementById("pmImageBtn_" + targetUsername)
    .addEventListener("click", () => {
      document.getElementById("pmImage_" + targetUsername).click();
    });

  document
    .getElementById("pmImage_" + targetUsername)
    .addEventListener("change", e => {
      const file = e.target.files[0];
      e.target.value = "";
      if (file) uploadDMImage(targetUsername, file);
    });

  /* ---------- DM Clip Upload (GIF / short video) ---------- */

  document
    .getElementById("pmClipBtn_" + targetUsername)
    .addEventListener("click", () => {
      document.getElementById("pmClip_" + targetUsername).click();
    });

  document
    .getElementById("pmClip_" + targetUsername)
    .addEventListener("change", e => {
      const file = e.target.files[0];
      e.target.value = "";
      if (file) uploadDMClip(targetUsername, file);
    });

  loadDMHistory(s.username, targetUsername).then(page => {
    const body = document.getElementById("pmBody_" + targetUsername);
    if (!body) return;
    body._history = page.messages;
    renderPMHistory(targetUsername, page.messages);
    attachPmScrollBack(targetUsername, page);
  });

  clearUnread(targetUsername);
  markConversationRead(targetUsername);
  if (window.updateDMListSidebar) updateDMListSidebar();
  updateDMBadge();
}

// Expose globally so chat.js / roster / profile can open DMs
window.openPrivateWindow = openPrivateWindow;

/* ---------- Send DM ---------- */

function sendPM(targetUsername) {
  const s = getSession();
  if (!s) return;

  const input = document.getElementById("pmInput_" + targetUsername);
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
    pmDrafts.delete(targetUsername);
    return;
  }

  const message = {
    from: s.username,
    to: targetUsername,
    text
  };

  socket.emit("privateMessage", message);
  input.value = "";
  pmDrafts.delete(targetUsername);
}

/* ---------- Render DM History ---------- */

function renderPMHistory(targetUsername, messages, options) {
  const s = getSession();
  const body = document.getElementById("pmBody_" + targetUsername);
  if (!body) return;

  const prepend = !!(options && options.prepend);

  // Preserve typing indicator if present
  const typingEl = document.getElementById("pmTyping_" + targetUsername);

  // A rebuild happens whenever a message arrives. Someone parked at the bottom
  // should follow the conversation down; someone who scrolled up into history
  // should stay exactly where they were reading.
  const prevHeight = body.scrollHeight;
  const prevTop = body.scrollTop;
  const stickToBottom = body.childElementCount === 0
    || (prevHeight - prevTop - body.clientHeight < 60);

  if (!prepend) body.innerHTML = "";

  // Captured once, before anything is inserted: every older row goes in above
  // it, which keeps the prepended page in chronological order.
  const anchor = prepend ? body.firstChild : null;

  messages.forEach(m => {
    // Skip SYSTEM messages that aren't for this conversation partner
    if (m.from === "SYSTEM") {
      // only show system messages addressed to this user
      if (m.to !== s.username) return;
      // if the current open DM is with another user, only show the system message
      // when it appears to relate to that partner (text includes their username)
      if (targetUsername !== "SYSTEM" && !(String(m.text || "").includes(targetUsername))) return;
    }

    const div = document.createElement("div");
    div.className = "message " + (m.from === s.username ? "me" : "");
    // Server id + time: message-extras.js keys the DM edit/delete actions and
    // the live dmEdited/dmDeleted updates off these.
    if (m._id || m.id) div.dataset.dmId = String(m._id || m.id);
    if (m.generatedMedia) div.dataset.generatedMedia = '1';
    if (m.time) div.dataset.dmTime = String(new Date(m.time).getTime());
    div.innerHTML = `
      <div style="font-size:13px;font-weight:700">${escapeHtml(m.from || "")}</div>
      <div style="margin-top:6px">${m.deleted ? "<i>message deleted</i>" : escapeHtml(m.text || "")}</div>
    `;

    if (m.type === "storyApproval") {
      div.className = "message system";
      const pendingId = m.storyId || "";
      div.innerHTML = `
        <div class="system-msg">
          ${escapeHtml(m.text || "")}
          ${pendingId
            ? `<button class="small-btn approveStoryBtn" data-id="${pendingId}">Approve</button>
               <button class="small-btn ghost declineStoryBtn" data-id="${pendingId}">Decline</button>
               <button class="small-btn ghost readStoryBtn" data-id="${pendingId}">Read</button>`
            : ""}
        </div>
      `;
    }

    if (m.type === "relationshipApproval") {
      div.className = "message system";
      div.innerHTML = `
        <div class="system-msg">
          ${escapeHtml(m.text || "")}
          <button class="small-btn approveRelBtn" data-rel-id="${m.relationshipId || ""}">
            Approve
          </button>
        </div>
      `;
    }

    // A match an opponent logged: it only counts toward both records once this
    // member confirms it.
    if (m.type === "matchApproval") {
      div.className = "message system";
      div.innerHTML = `
        <div class="system-msg">
          ${escapeHtml(m.text || "")}
          <button class="small-btn approveMatchBtn" data-id="${m.matchId || ""}">Approve</button>
          <button class="small-btn ghost declineMatchBtn" data-id="${m.matchId || ""}">Decline</button>
        </div>
      `;
    }

    // Somebody wants into a federation: the owner answers it right here.
    if (m.type === "federationJoin") {
      div.className = "message system";
      const fedId = m.federationId || "";
      const applicant = m.applicant || m.from || "";
      const canAnswer = m.to === s.username && m.from !== s.username && !!fedId && !!applicant;
      div.innerHTML = `
        <div class="system-msg">
          ${escapeHtml(m.text || "")}
          ${canAnswer
            ? `<div class="fedJoinActions">
                 <button class="small-btn fedJoinApprove" data-fed-id="${escapeHtml(fedId)}" data-fed-user="${escapeHtml(applicant)}">Approve</button>
                 <button class="small-btn ghost fedJoinReject" data-fed-id="${escapeHtml(fedId)}" data-fed-user="${escapeHtml(applicant)}">Reject</button>
               </div>`
            : ""}
        </div>
      `;
    }

    if (m.imageUrl) {
      const img = document.createElement("img");
      img.src = pmImgSrc(m.imageUrl);
      img.referrerPolicy = "no-referrer";
      img.className = "chat-image";
      img.style.cssText = "max-width:220px;border-radius:8px;margin-top:6px;cursor:pointer";
      img.addEventListener("click", () => window.open(m.imageUrl, "_blank"));
      div.appendChild(img);
    }

    // GIF / short video clips (served from our /clips route)
    if (m.clipUrl) {
      const clipEl = createClipElement(m.clipUrl, m.clipType);
      if (m.clipType === "gif") {
        clipEl.addEventListener("click", () => window.open(m.clipUrl, "_blank"));
      }
      div.appendChild(clipEl);
    }

    if (anchor) body.insertBefore(div, anchor);
    else body.appendChild(div);
  });

  if (typingEl && !prepend) body.appendChild(typingEl);

  if (prepend) return; // the caller holds the scroll position instead
  if (stickToBottom) {
    if (typeof scrollChatToBottom === "function") {
      scrollChatToBottom(body);
    } else {
      body.scrollTop = body.scrollHeight;
    }
  } else {
    body.scrollTop = prevTop + (body.scrollHeight - prevHeight);
  }
}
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

// Approve / decline / read straight from the system DM in the conversation.
document.addEventListener("click", async (e) => {
  const button = e.target.closest && e.target.closest("button");
  if (!button) return;

  const username = getSession() && getSession().username;
  const storyId = button.dataset.id;
  if (!storyId) return;

  if (button.classList.contains("approveStoryBtn")) {
    if (!window.StoryUI) return;
    button.disabled = true;
    if (await window.StoryUI.approveStory(storyId, username)) {
      button.parentElement.innerHTML = "Approved";
    } else {
      button.disabled = false;
    }
    return;
  }

  if (button.classList.contains("declineStoryBtn")) {
    if (!window.StoryUI) return;
    button.disabled = true;
    if (await window.StoryUI.declineStory(storyId, username)) {
      button.parentElement.innerHTML = "Declined — the author can revise it";
    } else {
      button.disabled = false;
    }
    return;
  }

  if (button.classList.contains("readStoryBtn")) {
    if (!window.StoryUI) return;
    const story = await window.StoryUI.fetchStory(storyId, username);
    if (story) window.StoryUI.openViewer(story);
    else window.StoryUI.toast("Could not open that story", "error");
  }
});

// Approve / decline a logged match straight from the system DM.
document.addEventListener("click", async (e) => {
  const button = e.target.closest && e.target.closest("button");
  if (!button) return;

  const matchId = button.dataset.id;
  if (!matchId) return;
  if (!button.classList.contains("approveMatchBtn") && !button.classList.contains("declineMatchBtn")) return;

  const action = button.classList.contains("approveMatchBtn") ? "approve" : "decline";
  button.disabled = true;

  const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/respond`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action })
  });
  const data = await res.json().catch(() => null);

  if (data && data.ok) {
    button.parentElement.innerHTML = action === "approve"
      ? "Match confirmed — it is on both records now"
      : "Match declined — nothing was counted";
  } else {
    button.disabled = false;
  }
});

// Answer a federation join request straight from the DM the owner received.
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
      ? `@${escapeHtml(applicant)} is in — say hello.`
      : `Request from @${escapeHtml(applicant)} rejected.`;
  } else {
    button.disabled = false;
    button.textContent = data && data.error === "already_member" ? "Already in" : "Try again";
  }
});

/**
 * Open the story editor for a conversation.
 *
 * The editor itself lives in public/js/story-ui.js (shared with the mobile
 * client): it keeps drafts, warns before losing unsaved work, can build the
 * story from hand-picked messages, and re-opens approval when an already
 * approved story is edited.
 */
function openStoryPopup(targetUsername, story) {
  if (!window.StoryUI) {
    alert("The story editor is still loading — try again in a moment.");
    return;
  }

  window.StoryUI.openEditor({
    partner: targetUsername,
    story: story || null,
    onSaved: () => { if (typeof loadSelfStories === "function") loadSelfStories(getSession().username); },
    onDeleted: () => { if (typeof loadSelfStories === "function") loadSelfStories(getSession().username); }
  });
}

/* ============================================================
   RECEIVE DM FROM SERVER
============================================================ */

let dmAlertSound = null;

function playDMAlertSound(){
  try {
    const settings = typeof window.getNotificationSoundSettings === 'function'
      ? window.getNotificationSoundSettings() : { enabled: true, volume: 1 };
    if (!settings.enabled || settings.volume <= 0) return;
    if (!dmAlertSound){
      dmAlertSound = new Audio('/sounds/ui-alert.mp3');
      dmAlertSound.preload = 'auto';
    }
    dmAlertSound.currentTime = 0;
    dmAlertSound.volume = settings.volume;
    const p = dmAlertSound.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch (e) {
    // Ignore audio errors (e.g., browser autoplay policy).
  }
}

/* ============================================================
   DM NOTIFICATION POPUP
============================================================ */
let dmNotifTimer = null;

function showDMNotification(username){
  const notif = document.getElementById('dmNotification');
  if (!notif) return;

  const userEl = document.getElementById('dmNotificationUser');
  if (userEl) userEl.textContent = username ? '@' + username : '';

  notif.style.display = 'flex';

  // Restart the slide-in animation even if the popup is already visible
  notif.style.animation = 'none';
  void notif.offsetWidth;
  notif.style.animation = '';

  // Auto-hide after 8 seconds
  clearTimeout(dmNotifTimer);
  dmNotifTimer = setTimeout(() => {
    notif.style.display = 'none';
  }, 8000);

  // Clicking the popup dismisses it and opens the DM window
  notif.onclick = () => {
    clearTimeout(dmNotifTimer);
    notif.style.display = 'none';
    if (username && typeof openPrivateWindow === 'function'){
      openPrivateWindow(username);
    }
  };
}

/* Tell the server a conversation is read, so the unread counts it sends on
   connect match what this browser already shows. */
function markConversationRead(partner) {
  const s = getSession();
  if (!s || !partner || partner === s.username) return;
  try {
    socket.emit("dmRead", { username: s.username, partner });
  } catch (e) {
    // Offline / not connected yet — the server keeps its old marker.
  }
}

socket.on("privateMessage", pm => {
  const me = getSession();
  if (!me) return;

  // Don't count our own echo as unread
  const other = pm.from === me.username ? pm.to : pm.from;
  if (!other || other === me.username) return;

  const isIncoming = pm.from !== me.username;

  // Sound + toast only for messages we received, not ones we sent
  if (isIncoming) {
    playDMAlertSound();
    showDMNotification(other);
  }

  const body = document.getElementById("pmBody_" + other);
  const pmWin = document.getElementById("pmWindow_" + other);
  const dmSidebar = document.getElementById("dmSidebar");
  const dmChatPane = document.getElementById("dmChatPane");
  const sidebarVisible = !dmSidebar || !dmChatPane || dmSidebar.style.display !== "none";
  const windowOpen = !!(pmWin && sidebarVisible);

  if (body && windowOpen) {
    const existing = body._history || [];
    const updated = [...existing, pm];
    body._history = updated;
    renderPMHistory(other, updated);
    // It is on screen, so it counts as read — otherwise the server would
    // report it as unread again on the next connect.
    markConversationRead(other);
  } else if (pm.from !== me.username) {
    incrementUnread(other);
    if (window.updateDMListSidebar) updateDMListSidebar();
    updateDMBadge();
  }
});

/* ---------- UNREAD CAUGHT UP FROM THE SERVER ----------
   The counter below only ever sees messages delivered over a live socket. A DM
   bridged in from Discord while nobody was connected — or while this tab was
   asleep — is stored on the server and would never badge. The server sends
   those counts every time we (re)connect; take the larger of the two so a
   message that was counted live is not counted twice. */
socket.on("dmUnread", ({ counts } = {}) => {
  if (!counts || typeof counts !== "object") return;

  const me = getSession();
  if (!me) return;

  const map = typeof getUnreadMap === "function" ? getUnreadMap() : {};
  let changed = false;

  Object.keys(counts).forEach(from => {
    if (!from || from === me.username) return;
    const n = Number(counts[from]) || 0;
    if (n > (Number(map[from]) || 0)) {
      map[from] = n;
      changed = true;
    }
  });

  if (!changed) return;

  if (typeof saveUnreadMap === "function") saveUnreadMap(map);
  if (window.updateDMListSidebar) updateDMListSidebar();
  updateDMBadge();
});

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
  const el = document.getElementById("pmTyping_" + from);
  if (el) el.style.display = "block";
});

socket.on("stopTypingDM", ({ from }) => {
  const el = document.getElementById("pmTyping_" + from);
  if (el) el.style.display = "none";
});

/* DM sidebar provided by utils.js */

// Approval requests pop up live, but they also land in the conversation as a
// system DM, so a request that arrives while the member is away is still there
// with its own Approve / Decline buttons (see renderPMHistory below).
socket.on("storyApprovalRequest", data => {
  if (window.StoryUI) {
    window.StoryUI.showApprovalPopup(data);
    return;
  }

  const { storyId, from, title } = data;
  const safeTitle = title ? escapeHtml(title) : "";
  const popup = document.createElement("div");
  popup.className = "modal";
  popup.innerHTML = `
    <div class="modal-content">
      <h2>Story Approval Request</h2>
      <p>${from} created a story involving your messages${title ? `: <strong>"${safeTitle}"</strong>` : ""}.</p>
      <button id="approveStoryBtn">Approve</button>
      <button id="denyStoryBtn">Deny</button>
    </div>
  `;
  document.body.appendChild(popup);

  document.getElementById("approveStoryBtn").onclick = async () => {
    const res = await fetch("/api/story/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ storyId, username: getSession().username })
    });
    const result = await res.json();
    if (!result.ok) return alert("Could not approve the story");
    alert(`Story${title ? ` "${title}"` : ""} approved. It is now saved on both profiles.`);
    popup.remove();
  };

  document.getElementById("denyStoryBtn").onclick = () => {
    popup.remove();
  };
});

// Published / declined / deleted notices keep the open profile lists honest.
socket.on("storyStatusChanged", () => {
  const s = getSession();
  if (!s) return;
  if (typeof loadSelfStories === "function") loadSelfStories(s.username);
  if (typeof loadSelfPendingStories === "function") loadSelfPendingStories(s.username);
});

socket.on("relationshipApprovalRequest", data => {
  const { relationshipId, from, type } = data;

  const popup = document.createElement("div");
  popup.className = "modal";
  popup.innerHTML = `
    <div class="modal-content">
      <h2>Relationship Request</h2>
      <p>${from} wants to add: <strong>${type}</strong></p>
      <button id="approveRelBtn">Approve</button>
      <button id="denyRelBtn">Deny</button>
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

/* ============================================================
   IMAGE CSS (add to your stylesheet)
============================================================ */
/*
.chat-image {
  max-width: 220px;
  border-radius: 8px;
  margin-top: 6px;
  cursor: pointer;
}
*/
