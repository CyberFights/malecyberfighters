function openListPopup(id) {
  const panel = document.getElementById(id);
  if (!panel) return;
  panel.style.display = "flex";
  if (id === "dmSidebar" && panel.classList.contains("dm-combined-window") && typeof window.bringChatPopupToFront === "function") {
    window.bringChatPopupToFront(panel);
  }
}

function closeListPopup(id) {
  const panel = document.getElementById(id);
  if (!panel) return;
  panel.style.display = "none";
  if (id === "dmSidebar" && typeof window.closeActiveDMChat === "function") {
    window.closeActiveDMChat();
  }
}

function makeDmWindowDraggable(dmWindow) {
  if (!dmWindow || !dmWindow.classList.contains("dm-combined-window")) return;

  let isDragging = false;
  let startX = 0, startY = 0;
  let initialLeft = 0, initialTop = 0;

  dmWindow.addEventListener("mousedown", (e) => {
    if (typeof window.bringChatPopupToFront === "function") {
      window.bringChatPopupToFront(dmWindow);
    }

    if (window.matchMedia && window.matchMedia("(max-width: 768px)").matches) return;
    if (e.button !== 0) return;

    const target = e.target;
    if (!target || typeof target.closest !== "function") return;
    if (target.closest("button, a, input, textarea, select, .dm-sidebar-item, .message, .pm-body, .dm-list")) {
      return;
    }

    const inHandle = target.closest(".side-panel-header, .pm-header, .dm-empty-state");
    if (!inHandle) return;

    const rect = dmWindow.getBoundingClientRect();
    if (!dmWindow.style.left || dmWindow.style.left === "auto" || dmWindow.style.left === "") {
      dmWindow.style.left = rect.left + "px";
      dmWindow.style.top = rect.top + "px";
      dmWindow.style.right = "auto";
      dmWindow.style.bottom = "auto";
    }

    isDragging = true;
    initialLeft = rect.left;
    initialTop = rect.top;
    startX = e.clientX;
    startY = e.clientY;
    dmWindow.classList.add("dm-dragging");
    dmWindow.style.transition = "none";
    e.preventDefault();
  });

  document.addEventListener("mousemove", (e) => {
    if (!isDragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    const maxLeft = Math.max(0, window.innerWidth - dmWindow.offsetWidth);
    const maxTop = Math.max(0, window.innerHeight - dmWindow.offsetHeight);
    const newLeft = Math.max(0, Math.min(initialLeft + dx, maxLeft));
    const newTop = Math.max(0, Math.min(initialTop + dy, maxTop));
    dmWindow.style.left = newLeft + "px";
    dmWindow.style.top = newTop + "px";
  });

  document.addEventListener("mouseup", () => {
    if (!isDragging) return;
    isDragging = false;
    dmWindow.classList.remove("dm-dragging");
    dmWindow.style.transition = "";
  });
}

makeDmWindowDraggable(document.getElementById("dmSidebar"));

document.getElementById("btnDMs")?.addEventListener("click", () => {
  openListPopup("dmSidebar");
  if (window.updateDMListSidebar) window.updateDMListSidebar();
  if (window.updateDMBadge) window.updateDMBadge();
});

document.getElementById("btnRooms")?.addEventListener("click", () => {
  openListPopup("roomsSidebar");
  if (typeof renderRoomsSidebar === "function") renderRoomsSidebar();
});

document.getElementById("closeDmSidebar")?.addEventListener("click", () => {
  closeListPopup("dmSidebar");
});

document.getElementById("closeRoomsSidebar")?.addEventListener("click", () => {
  closeListPopup("roomsSidebar");
});

["dmSidebar", "roomsSidebar"].forEach(id => {
  const el = document.getElementById(id);
  if (!el || el.classList.contains("dm-combined-window")) return;
  el.addEventListener("click", e => {
    if (e.target === e.currentTarget) closeListPopup(id);
  });
});

document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  closeListPopup("dmSidebar");
  closeListPopup("roomsSidebar");
});
