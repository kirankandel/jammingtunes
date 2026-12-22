// The dark mode switch. Black liquid creeps out of the switch and leaves the dark page behind it;
// switching back draws it in again. The page starts in the device's own mode (theme-start.js).

import { symbioteFrames } from "./symbiote.js";

const STORAGE_KEY = "jammingtunes.theme";
const DURATION_MS = 700;

const root = document.documentElement;
const deviceDark = matchMedia("(prefers-color-scheme: dark)");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const deviceTheme = () => (deviceDark.matches ? "dark" : "light");

function savedTheme() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

// Choosing what the device already uses goes back to following the device.
function remember(theme) {
  try {
    if (theme === deviceTheme()) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, theme);
  } catch (error) {
    console.warn("Could not remember the colour mode:", error);
  }
}

/** @param {HTMLButtonElement} toggle */
export function attachThemeToggle(toggle) {
  let changing = false;

  function apply(theme) {
    root.dataset.theme = theme;
    toggle.setAttribute("aria-checked", String(theme === "dark"));
  }

  function framesFromToggle() {
    const box = toggle.getBoundingClientRect();
    return symbioteFrames({ x: box.left + box.width / 2, y: box.top + box.height / 2, width: innerWidth, height: innerHeight });
  }

  async function change(theme) {
    if (reducedMotion.matches || document.hidden) return apply(theme);
    if (document.startViewTransition) await spread(theme, framesFromToggle(), apply);
    else await spreadOverlay(theme, framesFromToggle(), apply);
  }

  toggle.addEventListener("click", async () => {
    if (changing) return;
    changing = true;
    const theme = root.dataset.theme === "dark" ? "light" : "dark";
    remember(theme);
    try {
      await change(theme);
    } catch (error) {
      // The effect is decoration: whatever stops it, the mode still changes.
      console.warn("The colour mode changed without its effect:", error);
      apply(theme);
    } finally {
      changing = false;
    }
  });

  const follow = () => apply(savedTheme() ?? deviceTheme());
  deviceDark.addEventListener("change", follow);
  addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY) follow();
  });
  apply(root.dataset.theme);
}

// The dark page always lies on top, clipped to the creature: it grows out of the switch on the way to
// dark and back into it on the way out. It starts pure black, and the page surfaces through it.
async function spread(theme, frames, apply) {
  let animations = [];
  root.dataset.symbiote = root.dataset.theme;
  try {
    const transition = document.startViewTransition(() => {
      apply(theme);
      root.dataset.symbiote = theme;
    });
    await transition.ready;
    const timing = { duration: DURATION_MS, fill: "both", direction: theme === "dark" ? "normal" : "reverse" };
    const page = `::view-transition-${theme === "dark" ? "new" : "old"}(dark-page)`;
    animations = [
      root.animate({ clipPath: frames }, { ...timing, pseudoElement: "::view-transition-group(dark-page)" }),
      root.animate({ opacity: [0, 0, 1, 1], offset: [0, 0.35, 0.85, 1] }, { ...timing, pseudoElement: page }),
    ];
    await transition.finished;
  } finally {
    for (const animation of animations) animation.cancel();
    delete root.dataset.symbiote;
  }
}

// Without view transitions both pages can't be on screen at once, so solid black covers the change.
async function spreadOverlay(theme, frames, apply) {
  const cover = Object.assign(document.createElement("div"), { className: "symbiote" });
  const fade = (from, to) => cover.animate({ opacity: [from, to] }, { duration: 160, fill: "both" }).finished;
  const flow = (direction) => cover.animate({ clipPath: frames }, { duration: DURATION_MS - 160, fill: "both", direction }).finished;
  document.body.append(cover);
  try {
    await (theme === "dark" ? flow("normal") : fade(0, 1));
    apply(theme);
    await (theme === "dark" ? fade(1, 0) : flow("reverse"));
  } finally {
    cover.remove();
  }
}
