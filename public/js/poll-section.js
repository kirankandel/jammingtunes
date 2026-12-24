// Quiz & polls, on the guest page and the deck: the open poll or question on top, earlier ones folded below.
// Every vote in the room re-sends the polls, so cards that haven't changed are kept, and an
// expanded result, keyboard focus and a link's highlight all survive the ones that have.
import { renderKeyed } from "./keyed-list.js";
import { openQuizCard } from "./open-quiz-card.js";
import { pollCard } from "./poll-card.js";
import { summarisePoll } from "./poll-summary.js";
import { quizCard } from "./quiz-card.js";

// House lights: the rest of the page dims around a poll opened from its link, then comes back up.
const LIGHTS_DOWN_MS = 1300;
// Matches the fade in components.css.
const LIGHTS_UP_MS = 700;

/**
 * @param {{
 *   openList: HTMLElement,
 *   earlier: HTMLElement,
 *   earlierList: HTMLElement,
 *   empty: HTMLElement,
 *   canClose: () => boolean,
 *   sharedScreen?: boolean,
 * }} parts  earlier: wraps earlierList and its heading, hidden while there are none.
 *   sharedScreen: the whole room may be looking, so an open question's answer stays hidden even once it's been answered here
 */
export function attachPollSection({ openList, earlier, earlierList, empty, canClose, sharedScreen = false }) {
  const expanded = new Set();
  let lit = null;

  /** @param {any[]} polls  oldest first, as the server sends them */
  function update(polls) {
    const refocus = rememberFocus();
    const open = polls.filter((poll) => !poll.closed);
    const closed = polls.filter((poll) => poll.closed).reverse();
    // Whoever was watching a quiz wants to see who won, not go looking for it.
    for (const poll of closed) if (poll.kind.endsWith("quiz") && openList.querySelector(`[data-key="${poll.id}"]`)) expanded.add(poll.id);
    const key = (poll) => poll.id;
    renderKeyed(openList, open, { key, signature: (poll) => [poll, canClose()], render: openEntry });
    renderKeyed(earlierList, closed, { key, signature: (poll) => poll, render: earlierEntry });
    earlier.hidden = closed.length === 0;
    empty.hidden = polls.length > 0;
    refocus();
  }

  function openEntry(poll) {
    const entry = document.createElement("li");
    entry.className = "poll-entry";
    entry.append(card(poll));
    return entry;
  }

  function earlierEntry(poll) {
    const entry = document.createElement("li");
    entry.className = "poll-entry";
    const details = Object.assign(document.createElement("details"), { className: "poll-earlier", open: expanded.has(poll.id) });
    const summary = document.createElement("summary");
    const text = document.createElement("span");
    text.append(
      Object.assign(document.createElement("span"), { className: "poll-earlier-question", textContent: poll.question }),
      Object.assign(document.createElement("span"), { className: "poll-earlier-result", textContent: summarisePoll(poll) }),
    );
    summary.append(text);
    details.append(summary, card(poll));
    details.addEventListener("toggle", () => (details.open ? expanded.add(poll.id) : expanded.delete(poll.id)));
    entry.append(details);
    return entry;
  }

  function card(poll) {
    const element = cardFor(poll);
    if (lit?.pollId === poll.id) light(element);
    return element;
  }

  function cardFor(poll) {
    if (poll.kind === "open-quiz") return openQuizCard(poll, { canClose: canClose(), sharedScreen });
    if (poll.kind === "quiz") return quizCard(poll, { canClose: canClose() });
    return pollCard(sharedScreen && !poll.closed ? { ...poll, answer: null } : poll, { canClose: canClose() });
  }

  function light(element) {
    element.classList.add("is-lit");
    // A card redrawn halfway carries on from where the last one was.
    element.style.setProperty("--lit-delay", `${lit.since - performance.now()}ms`);
    // The bars fill one after another.
    element.querySelectorAll(".poll-option").forEach((option, index) => option.style.setProperty("--turn", String(index)));
  }

  const entryOf = (pollId) => [...openList.children, ...earlierList.children].find((entry) => entry.dataset.key === pollId);

  // A redrawn card is a new element, so focus moves to the same control on it, or to the poll itself.
  function rememberFocus() {
    const focused = document.activeElement;
    const pollId = focused?.closest(".poll-entry")?.dataset.key;
    if (!pollId) return () => {};
    const { option } = focused.dataset;
    return () => {
      if (focused.isConnected) return focused.focus({ preventScroll: true });
      const entry = entryOf(pollId);
      if (!entry) return;
      const same = option === undefined ? null : entry.querySelector(`button[data-option="${option}"]:enabled`);
      (same?.checkVisibility() ? same : focusable(entry)).focus({ preventScroll: true });
    };
  }

  function focusable(entry) {
    entry.tabIndex = -1;
    return entry;
  }

  function unlight() {
    lit = null;
    delete document.documentElement.dataset.houseLights;
    for (const element of document.querySelectorAll(".poll.is-lit")) element.classList.remove("is-lit");
  }

  /** Brings a poll into view and dims everything around it for a moment. False if it's no longer here. */
  function reveal(pollId) {
    const entry = entryOf(pollId);
    if (!entry) return false;
    const details = entry.querySelector("details");
    if (details) details.open = true;
    unlight();
    const since = performance.now();
    lit = { pollId, since };
    light(entry.querySelector(".poll"));
    document.documentElement.dataset.houseLights = "down";
    // Another poll may have been opened since.
    const ifStillLit = (then) => () => lit?.since === since && then();
    setTimeout(ifStillLit(() => (document.documentElement.dataset.houseLights = "up")), LIGHTS_DOWN_MS);
    setTimeout(ifStillLit(unlight), LIGHTS_DOWN_MS + LIGHTS_UP_MS);
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    entry.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });
    // Keyboard and screen reader users land on the poll too.
    focusable(entry).focus({ preventScroll: true });
    return true;
  }

  return { update, reveal };
}
