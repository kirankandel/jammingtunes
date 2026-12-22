// A tab list over panels (WAI-ARIA tabs pattern): click or arrow keys switch, and the last tab
// picked is remembered on this machine so the deck reopens where the host left it.

/**
 * @param {HTMLElement} tablist  holds buttons with role="tab" and aria-controls
 * @param {string} storageKey
 * @param {(tabId: string) => void} [onSelect]  called after a tab's panel comes on screen
 * @returns {(tabId: string) => void} selects a tab, e.g. to bring People forward
 */
export function attachTabs(tablist, storageKey, onSelect = () => {}) {
  const tabs = [...tablist.querySelectorAll('[role="tab"]')];

  function select(tab, { focus = false } = {}) {
    for (const other of tabs) {
      const selected = other === tab;
      other.setAttribute("aria-selected", String(selected));
      other.tabIndex = selected ? 0 : -1;
      document.getElementById(other.getAttribute("aria-controls")).hidden = !selected;
    }
    if (focus) tab.focus();
    remember(storageKey, tab.id);
    onSelect(tab.id);
  }

  tablist.addEventListener("click", (event) => {
    const tab = event.target.closest('[role="tab"]');
    if (tab) select(tab);
  });

  tablist.addEventListener("keydown", (event) => {
    const current = tabs.indexOf(document.activeElement);
    if (current === -1) return;
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const target = step ? tabs[(current + step + tabs.length) % tabs.length] : { Home: tabs[0], End: tabs.at(-1) }[event.key];
    if (!target) return;
    event.preventDefault();
    select(target, { focus: true });
  });

  const saved = tabs.find((tab) => tab.id === recall(storageKey));
  if (saved) select(saved);

  return (tabId) => {
    const tab = tabs.find((candidate) => candidate.id === tabId);
    if (tab) select(tab);
  };
}

// Storage can be unavailable (private mode, blocked storage); remembering the tab is a convenience.
function remember(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    console.warn("Could not remember the open tab:", error);
  }
}

function recall(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
