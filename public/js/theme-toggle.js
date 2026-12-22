// The dark mode switch. The switch opens like a manhole and black liquid creeps out,
// leaving the dark page behind it; switching back draws it in again. The page starts in the device's own mode (theme-start.js).

import { animateManhole, coveredAt, createManhole, HOLE_RADIUS, pageLiquid, pageSurface, play } from "./manhole.js";
import { symbioteFrames } from "./symbiote.js";

const STORAGE_KEY = "jammingtunes.theme";
const FADE_MS = 100;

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
  // Set while the effect runs; aborting it jumps to the end.
  let running = null;

  function apply(theme) {
    root.dataset.theme = theme;
    toggle.setAttribute("aria-checked", String(theme === "dark"));
  }

  // above: how far the picture being clipped starts above the visible page.
  function framesFromToggle(above = 0) {
    const box = toggle.getBoundingClientRect();
    return symbioteFrames({ x: box.left + box.width / 2, y: box.top + box.height / 2 + above, rim: HOLE_RADIUS - 1, width: innerWidth, height: innerHeight + above });
  }

  async function change(theme, skip) {
    if (reducedMotion.matches || document.hidden) return apply(theme);
    const effect = { framesFromToggle, manhole: createManhole(toggle), skip };
    if (document.startViewTransition) await spread(theme, effect, apply);
    else await spreadOverlay(theme, effect, apply);
  }

  toggle.addEventListener("click", async () => {
    if (running) return running.abort();
    running = new AbortController();
    const theme = root.dataset.theme === "dark" ? "light" : "dark";
    remember(theme);
    try {
      await change(theme, running.signal);
    } catch (error) {
      // The effect is decoration: whatever stops it, the mode still changes.
      console.warn("The colour mode changed without its effect:", error);
      apply(theme);
    } finally {
      running = null;
    }
  });
  // During a view transition the page can't be reached, so a click anywhere lands on the root.
  root.addEventListener("click", (event) => {
    if (event.target === root) running?.abort();
  });

  const follow = () => apply(savedTheme() ?? deviceTheme());
  deviceDark.addEventListener("change", follow);
  addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY) follow();
  });
  apply(root.dataset.theme);
}

// The dark page always lies on top, clipped to the creature: it grows out of the hole on the way to
// dark and back into it on the way out. It starts pure black, and the page surfaces through it.
async function spread(theme, { framesFromToggle, manhole, skip }, apply) {
  let animations = [];
  root.dataset.symbiote = root.dataset.theme;
  try {
    const transition = document.startViewTransition(() => {
      apply(theme);
      root.dataset.symbiote = theme;
      document.body.append(manhole);
    });
    const ready = transition.ready.then(() => true, (error) => {
      // The mode still changes, and cleaning up has to wait for that.
      if (!skip.aborted) console.warn("The colour mode changed without its effect:", error);
      return false;
    });
    skip.addEventListener("abort", () => transition.skipTransition());
    if (await ready) {
      const page = `::view-transition-${theme === "dark" ? "new" : "old"}(dark-page)`;
      animations = [
        play(root, pageLiquid(theme, framesFromToggle(hiddenAbove(manhole))), { pseudoElement: "::view-transition-group(dark-page)" }),
        play(root, pageSurface(theme), { pseudoElement: page }),
        ...animateManhole(manhole, theme),
      ];
    }
    await transition.finished;
  } finally {
    for (const animation of animations) animation.cancel();
    manhole.remove();
    delete root.dataset.symbiote;
  }
}

// On a phone a view transition's picture also covers the area behind the address bar, so it starts
// above the visible page. The browser has placed the manhole within it, which tells by how much.
function hiddenAbove(manhole) {
  const { transform } = getComputedStyle(root, "::view-transition-group(manhole)");
  return new DOMMatrix(transform).f - manhole.getBoundingClientRect().top;
}

// Without view transitions both pages can't be on screen at once, so solid black covers the change.
async function spreadOverlay(theme, { framesFromToggle, manhole, skip }, apply) {
  const cover = Object.assign(document.createElement("div"), { className: "symbiote" });
  document.body.append(cover, manhole);
  const animations = [play(cover, pageLiquid(theme, framesFromToggle())), ...animateManhole(manhole, theme)];
  const covered = cover.animate(null, coveredAt(theme));
  animations.push(covered);
  // Its colour fades rather than its opacity, which the liquid's own keyframes set.
  const fade = (backgroundColor) => animations.push(cover.animate({ backgroundColor }, { duration: FADE_MS, fill: "both" }));
  if (theme === "light") fade(["transparent", "var(--symbiote)"]);
  skip.addEventListener("abort", () => animations.forEach((animation) => animation.finish()));
  try {
    await covered.finished;
    apply(theme);
    if (skip.aborted) return;
    if (theme === "dark") fade(["var(--symbiote)", "transparent"]);
    await Promise.all(animations.map((animation) => animation.finished));
  } finally {
    cover.remove();
    manhole.remove();
  }
}
