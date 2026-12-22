// The dark mode switch as a manhole: its face is the cover, which slides aside to let the black
// liquid out of the hole or back in. This is only the picture; theme-toggle.js runs it and spreads
// the liquid over the page.

import { sinkingFrames } from "./symbiote.js";

export const TOTAL_MS = 1100;
/** The switch's radius, and so the hole's. */
export const HOLE_RADIUS = 22;

// When the liquid is on the page, and when it starts to rise in the hole, fills it, sinks and is gone.
const TIMES = {
  dark: { page: [230, 790], rise: 50, full: 255, sink: 660, gone: 900 },
  light: { page: [110, 600], rise: 230, full: 370, sink: 560, gone: 900 },
};
// The cover opens fast, since a thumb hides that on a phone, and closes slowly enough to be seen.
const LIFTED = 40;
const OPEN = 170;
const CLOSING = 810;
const OVER_THE_HOLE = 985;
const SHUT = 1035;
const FACE_CHANGE = [850, 945];

const at = (ms) => ms / TOTAL_MS;
const between = ([from, to], share) => at(from + (to - from) * share);

/** Runs keyframes over the whole effect, so every part keeps time with the others. */
export function play(element, keyframes, options = {}) {
  return element.animate(keyframes, { duration: TOTAL_MS, fill: "both", ...options });
}

/** The liquid's outline on the page. It's only there while the hole, which is just as wide, is open. */
export function pageLiquid(theme, frames) {
  const { page } = TIMES[theme];
  const shapes = theme === "dark" ? frames : frames.toReversed();
  const [before, after] = theme === "dark" ? [0, 1] : [1, 0];
  return [
    { offset: 0, clipPath: shapes[0], opacity: before },
    ...shapes.map((clipPath, index) => ({ offset: between(page, index / (shapes.length - 1)), clipPath })),
    { offset: 1, clipPath: shapes.at(-1), opacity: after },
    ...appear(theme === "dark" ? page[0] : page[1], before, after),
  ].sort((a, b) => a.offset - b.offset);
}

/** The dark page surfacing through the liquid, or sinking back into it. */
export function pageSurface(theme) {
  const { page } = TIMES[theme];
  const steps = theme === "dark" ? [[0.35, 0], [0.85, 1]] : [[0.15, 1], [0.65, 0]];
  const [[, first], [, last]] = steps;
  return [{ offset: 0, opacity: first }, ...steps.map(([share, opacity]) => ({ offset: between(page, share), opacity })), { offset: 1, opacity: last }];
}

/** How long until the liquid covers the page (dark), or until it starts to leave (light). */
export const coveredAt = (theme) => (theme === "dark" ? TIMES.dark.page[1] : TIMES.light.page[0]);

const appear = (ms, before, after) => [
  { offset: at(ms - 1), opacity: before },
  { offset: at(ms), opacity: after },
];

const NOTCHES = Array.from({ length: 6 }, (_, index) => `<path d="M23 7.5v2.5" transform="rotate(${index * 60 + 30} 23 23)" />`).join("");

/** @param {HTMLButtonElement} toggle  @returns {HTMLElement} the hole and its cover, over the switch */
export function createManhole(toggle) {
  const box = toggle.getBoundingClientRect();
  const manhole = Object.assign(document.createElement("div"), { className: "manhole" });
  manhole.ariaHidden = "true";
  manhole.style.left = `${box.left + box.width / 2}px`;
  manhole.style.top = `${box.top + box.height / 2}px`;
  const face = (mode) => `<span class="manhole-face" data-face="${mode}"><svg class="manhole-notches" viewBox="0 0 46 46">${NOTCHES}</svg></span>`;
  manhole.innerHTML = `
    <span class="manhole-hole"><span class="manhole-wet"></span><span class="manhole-level"></span><span class="manhole-glint"></span></span>
    <span class="manhole-rim"></span>
    <span class="manhole-cover">${face("light")}${face("dark")}</span>`;
  for (const [mode, icon] of [["light", ".theme-sun"], ["dark", ".theme-moon"]]) {
    manhole.querySelector(`[data-face="${mode}"]`).append(toggle.querySelector(icon).cloneNode(true));
  }
  return manhole;
}

/** @returns {Animation[]} */
export function animateManhole(manhole, theme) {
  const part = (name) => manhole.querySelector(name);
  const level = levelKeyframes(TIMES[theme], sinkingFrames());
  return [
    play(part(".manhole-cover"), coverKeyframes()),
    play(part(".manhole-level"), level),
    play(part(".manhole-wet"), level),
    play(part(".manhole-glint"), glintKeyframes(TIMES[theme])),
    play(part(".manhole-hole"), [{ offset: 0, opacity: 0 }, { offset: at(30), opacity: 1 }, ...appear(SHUT, 1, 0), { offset: 1, opacity: 0 }]),
    play(part(".manhole-rim"), rimKeyframes(TIMES[theme])),
    // Shut, the cover fades to leave the plain switch underneath.
    play(manhole, [{ offset: 0, opacity: 0 }, { offset: at(30), opacity: 1 }, { offset: at(SHUT), opacity: 1 }, { offset: 1, opacity: 0 }]),
    play(part('[data-face="dark"]'), faceKeyframes(theme)),
  ];
}

// The liquid runs over the rim while the hole is full, so it only shows faintly then.
function rimKeyframes({ full, sink }) {
  return [
    { offset: 0, opacity: 0 },
    { offset: at(30), opacity: 1 },
    { offset: at(full - 40), opacity: 1 },
    { offset: at(full + 40), opacity: 0.2 },
    { offset: at(sink), opacity: 0.2 },
    { offset: at(sink + 80), opacity: 1 },
    { offset: at(OVER_THE_HOLE), opacity: 1 },
    { offset: at(SHUT), opacity: 0 },
    { offset: 1, opacity: 0 },
  ];
}

function coverKeyframes() {
  const raised = "0 4px 0 rgb(0 0 0 / 38%)";
  const flat = "0 0 0 rgb(0 0 0 / 38%)";
  const aside = "translate(-22px, 33px) rotate(-52deg)";
  return [
    { offset: 0, transform: "none", boxShadow: flat, easing: "cubic-bezier(.3, 0, .6, 1)" },
    { offset: at(LIFTED), transform: "translate(-1px, -3px) rotate(-4deg) scale(1.08)", boxShadow: raised, easing: "cubic-bezier(.3, 0, .2, 1)" },
    { offset: at(OPEN), transform: aside },
    { offset: at(CLOSING), transform: aside, easing: "cubic-bezier(.5, 0, .5, 1)" },
    { offset: at(OVER_THE_HOLE), transform: "translate(0, -3px) rotate(3deg) scale(1.1)", boxShadow: raised, easing: "cubic-bezier(.5, 0, 1, .6)" },
    { offset: at(SHUT), transform: "scale(.95)", boxShadow: flat, easing: "ease-out" },
    { offset: 1, transform: "none", boxShadow: flat },
  ];
}

// The moon's face opens over the sun's from the middle, or closes; fading would blur the two together.
function faceKeyframes(theme) {
  const [from, to] = theme === "dark" ? ["circle(0%)", "circle(80%)"] : ["circle(80%)", "circle(0%)"];
  const [start, end] = FACE_CHANGE;
  return [{ offset: 0, clipPath: from }, { offset: at(start), clipPath: from }, { offset: at(end), clipPath: to }, { offset: 1, clipPath: to }];
}

function levelKeyframes({ rise, full, sink, gone }, sinking) {
  const along = (shapes, from, to) => shapes.map((clipPath, index) => ({ offset: between([from, to], index / (shapes.length - 1)), clipPath }));
  const empty = sinking.at(-1);
  return [{ offset: 0, clipPath: empty }, ...along(sinking.toReversed(), rise, full), ...along(sinking, sink, gone), { offset: 1, clipPath: empty }];
}

function glintKeyframes({ full, sink, gone }) {
  const sunk = (share) => sink + (gone - sink) * share;
  return [
    { offset: 0, opacity: 0 },
    { offset: at(full - 60), opacity: 0 },
    { offset: at(full), opacity: 0.9, transform: "none" },
    { offset: at(sink), opacity: 0.9, transform: "none" },
    { offset: at(sunk(0.55)), opacity: 0.8, transform: "translate(5px, 9px) scale(.5)" },
    { offset: at(sunk(0.75)), opacity: 0, transform: "translate(6px, 12px) scale(.2)" },
    { offset: 1, opacity: 0 },
  ];
}
