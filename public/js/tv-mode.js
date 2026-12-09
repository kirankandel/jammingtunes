// TV mode: when the deck is on the shared screen, guests shouldn't be looking at addresses, Kick
// buttons and the volume slider. The page drops its admin parts and leaves the room's view:
// the video, what's playing, what's next, and how to join. T toggles it; Escape leaves.

const STORAGE_KEY = "jammingtunes.tv-mode";

/** @param {HTMLButtonElement} toggle */
export function attachTvMode(toggle) {
  function set(on) {
    document.body.dataset.tv = String(on);
    toggle.setAttribute("aria-pressed", String(on));
    toggle.textContent = on ? "Exit TV mode" : "TV mode";
    try {
      localStorage.setItem(STORAGE_KEY, String(on));
    } catch (error) {
      console.warn("Could not remember TV mode:", error);
    }
  }

  const isOn = () => document.body.dataset.tv === "true";
  toggle.addEventListener("click", () => set(!isOn()));

  document.addEventListener("keydown", (event) => {
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target.closest("input, textarea, select, [contenteditable]")) return;
    if (event.key === "Escape" && isOn()) set(false);
    else if (event.key.toLowerCase() === "t" && !event.target.closest("button, summary")) set(!isOn());
  });

  let saved = false;
  try {
    saved = localStorage.getItem(STORAGE_KEY) === "true";
  } catch {
    saved = false;
  }
  set(saved);
}
