import emojiGroups from "unicode-emoji-json/data-by-group.json";

const GROUP_ICONS = {
  "Smileys & Emotion": "😀",
  "People & Body": "👋",
  "Animals & Nature": "🐻",
  "Food & Drink": "🍔",
  "Travel & Places": "🌍",
  Activities: "⚽",
  Objects: "💡",
  Symbols: "🔣",
  Flags: "🏁",
};

const ALL_EMOJIS = emojiGroups.flatMap((group) =>
  group.emojis.map((item) => ({
    emoji: item.emoji,
    name: item.name,
    search: item.name.toLowerCase(),
    group: group.name,
  }))
);

let activePopover = null;
let cleanupListeners = null;

export function isEmojiPickerOpen() {
  return Boolean(activePopover);
}

export function closeEmojiPicker() {
  if (cleanupListeners) {
    cleanupListeners();
    cleanupListeners = null;
  }
  if (activePopover) {
    activePopover.remove();
    activePopover = null;
  }
}

export function openEmojiPicker({ anchor, onSelect, placeholder = "Search emoji…" }) {
  if (activePopover && activePopover.dataset.anchorId && anchor?.id && activePopover.dataset.anchorId === anchor.id) {
    closeEmojiPicker();
    return;
  }
  closeEmojiPicker();

  const popover = document.createElement("div");
  popover.className = "emoji-popover";
  popover.setAttribute("role", "dialog");
  popover.setAttribute("aria-label", placeholder);
  if (anchor?.id) popover.dataset.anchorId = anchor.id;

  const search = document.createElement("input");
  search.type = "text";
  search.className = "emoji-search";
  search.placeholder = placeholder;
  search.autocomplete = "off";
  search.spellcheck = false;

  const tabs = document.createElement("div");
  tabs.className = "emoji-tabs";

  const grid = document.createElement("div");
  grid.className = "emoji-grid";

  let activeGroup = emojiGroups[0]?.name || "Smileys & Emotion";

  const renderTabs = () => {
    tabs.innerHTML = "";
    const searching = Boolean(search.value.trim());
    for (const group of emojiGroups) {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = `emoji-tab${!searching && activeGroup === group.name ? " is-active" : ""}`;
      tab.textContent = GROUP_ICONS[group.name] || "😀";
      tab.title = group.name;
      tab.addEventListener("click", (e) => {
        e.stopPropagation();
        activeGroup = group.name;
        if (search.value) search.value = "";
        renderTabs();
        renderGrid();
      });
      tabs.appendChild(tab);
    }
  };

  const renderGrid = () => {
    const q = search.value.trim().toLowerCase();
    const matches = q
      ? ALL_EMOJIS.filter((item) => item.emoji.includes(q) || item.search.includes(q))
      : ALL_EMOJIS.filter((item) => item.group === activeGroup);

    grid.innerHTML = "";
    const frag = document.createDocumentFragment();
    for (const item of matches) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "emoji-item";
      btn.textContent = item.emoji;
      btn.title = item.name;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        closeEmojiPicker();
        onSelect(item.emoji);
      });
      frag.appendChild(btn);
    }
    grid.appendChild(frag);
    grid.scrollTop = 0;
  };

  search.addEventListener("input", () => {
    renderTabs();
    renderGrid();
  });
  search.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeEmojiPicker();
    } else if (e.key === "Enter") {
      const first = grid.querySelector(".emoji-item");
      if (first) {
        e.preventDefault();
        first.click();
      }
    }
  });

  popover.appendChild(search);
  popover.appendChild(tabs);
  popover.appendChild(grid);
  document.body.appendChild(popover);
  activePopover = popover;
  renderTabs();
  renderGrid();

  const rect = anchor.getBoundingClientRect();
  const popRect = popover.getBoundingClientRect();
  const left = Math.max(8, Math.min(rect.right - popRect.width, window.innerWidth - popRect.width - 8));
  const fitsAbove = rect.top - popRect.height - 8 >= 8;
  const top = fitsAbove ? rect.top - popRect.height - 6 : Math.min(rect.bottom + 6, window.innerHeight - popRect.height - 8);
  popover.style.left = `${left}px`;
  popover.style.top = `${Math.max(8, top)}px`;

  const onDocDown = (e) => {
    if (popover.contains(e.target) || anchor.contains(e.target)) return;
    closeEmojiPicker();
  };
  const onDocKey = (e) => {
    if (e.key !== "Escape") return;
    // Only the picker closes, not the dialog it was opened from.
    e.preventDefault();
    e.stopPropagation();
    closeEmojiPicker();
  };
  document.addEventListener("mousedown", onDocDown, true);
  document.addEventListener("keydown", onDocKey, true);
  cleanupListeners = () => {
    document.removeEventListener("mousedown", onDocDown, true);
    document.removeEventListener("keydown", onDocKey, true);
  };

  search.focus({ preventScroll: true });
}
