// Polls and questions (a question is a poll with a right answer) and quizzes: voting, closing,
// links, and the lines about them in chat. The cards are in the Quiz & polls section
// (poll-section.js) and the form that starts one is ask-form.js. Chat redraws its list on every
// message, and votes arrive on their own, so the latest state is kept here to fill each line from.
import { attachAskForm } from "./ask-form.js";
import { nameTone } from "./chat.js";
import { copyLink } from "./invite.js";

const COPIED_FOR_MS = 2000;

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/**
 * @param {{
 *   startUrl: string,
 *   voteUrl: (pollId: string) => string,
 *   nextUrl: (quizId: string) => string,
 *   closeUrl: (pollId: string) => string,
 *   linkBase: () => string,
 *   mySeatId: () => string | null,
 *   onError: (message: string) => void,
 *   onOpen: (pollId: string) => void,
 * }} options  linkBase: this app's address as other people's phones can open it. onOpen: brings the poll into view in the section.
 */
export function attachPolls({ startUrl, voteUrl, nextUrl, closeUrl, linkBase, mySeatId, onError, onOpen }) {
  /** @type {Map<string, any>} */
  let polls = new Map();
  const openForm = attachAskForm(startUrl);

  document.addEventListener("click", (event) => {
    const vote = event.target.closest("button[data-poll-vote]");
    if (vote) return send(voteUrl(vote.dataset.pollVote), { option: Number(vote.dataset.option), ...(vote.dataset.question && { question: Number(vote.dataset.question) }) }, vote);
    const next = event.target.closest("button[data-poll-next]");
    if (next) return send(nextUrl(next.dataset.pollNext), { question: Number(next.dataset.question) }, next);
    const close = event.target.closest("button[data-poll-close]");
    if (close) return send(closeUrl(close.dataset.pollClose), null, close);
    const copy = event.target.closest("button[data-poll-copy]");
    if (copy) return copyPollLink(copy);
    const open = event.target.closest("button[data-poll-open]");
    if (open) onOpen(open.dataset.pollOpen);
  });

  // The link leaves out the session code: it leads to the poll, but doesn't let anyone in.
  async function copyPollLink(button) {
    if (!(await copyLink(`${linkBase()}/#poll=${encodeURIComponent(button.dataset.pollCopy)}`))) return;
    button.textContent = "Copied";
    setTimeout(() => (button.textContent = "Copy link"), COPIED_FOR_MS);
  }

  // Marked busy rather than disabled: a disabled button would drop keyboard focus.
  async function send(url, body, button) {
    if (button.ariaBusy === "true") return;
    button.ariaBusy = "true";
    await post(url, body);
    button.ariaBusy = null;
  }

  /** Whether it went through; if not, the person has been told why. */
  async function post(url, body) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: body ? { "Content-Type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "That didn't go through.");
      return true;
    } catch (error) {
      console.error(error);
      onError(error instanceof Error ? error.message : "That didn't go through.");
      return false;
    }
  }

  /** Opens an open quiz's next question for this person. False if it didn't open. */
  function showNext(quizId, question) {
    return post(nextUrl(quizId), { question });
  }

  /** The chat item for a poll message; filled again whenever the poll changes. */
  function renderPollMessage(message) {
    const item = document.createElement("li");
    item.className = "chat-item is-poll";
    item.dataset.messageId = message.id;
    item.dataset.pollId = message.pollId;
    item.dataset.seatId = message.seatId;
    item.dataset.name = message.name;
    item.dataset.asked = message.kind === "quiz" ? `started a quiz, ${message.text}` : `asked: ${message.text}`;
    item.dataset.at = String(message.at);
    fill(item);
    return item;
  }

  function fill(item) {
    const poll = polls.get(item.dataset.pollId);
    const mine = item.dataset.seatId === mySeatId();
    const time = Object.assign(document.createElement("time"), {
      className: "chat-time",
      dateTime: new Date(Number(item.dataset.at)).toISOString(),
      textContent: timeFormat.format(Number(item.dataset.at)),
    });
    const name = Object.assign(document.createElement("span"), { className: `chat-name ${nameTone(item.dataset.seatId)}`, textContent: mine ? "You" : item.dataset.name });
    item.replaceChildren(time, name, ...pointer(item.dataset.asked, poll));
  }

  function pointer(asked, poll) {
    const text = Object.assign(document.createElement("span"), { className: "chat-text", textContent: asked });
    if (!poll) return [text];
    const open = Object.assign(document.createElement("button"), { type: "button", className: "text-button poll-open", textContent: "Open" });
    open.dataset.pollOpen = poll.id;
    open.setAttribute("aria-label", `Open “${poll.question}”`);
    return [text, open];
  }

  /** New poll state from the server: refills every poll's line in chat. */
  function update(list) {
    polls = new Map(list.map((poll) => [poll.id, poll]));
    for (const item of document.querySelectorAll(".chat-item.is-poll")) fill(item);
  }

  function hasOpenPoll() {
    return [...polls.values()].some((poll) => !poll.closed);
  }

  /** An open quiz runs for hours, so it doesn't stop anything else being asked. */
  function canAsk() {
    return [...polls.values()].every((poll) => poll.closed || poll.kind === "open-quiz");
  }

  return { renderPollMessage, update, showNext, openForm, hasOpenPoll, canAsk };
}
