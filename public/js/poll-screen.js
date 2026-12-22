// The open poll on the video, for the room to read from across it: the question, live bars, and a
// nudge to vote from a phone. When it closes, the result stays up briefly, then the panel goes.
// A question shows only how many have answered until it closes, even if the host has answered it:
// this is the whole room's screen.

const RESULT_SHOWN_MS = 12_000;

/** @param {HTMLElement} layer */
export function attachPollScreen(layer) {
  let shownId = null;
  let hideTimer = null;

  /** @param {Array<any>} polls  the deck's poll views, oldest first */
  return function renderPollScreen(polls) {
    const open = polls.find((poll) => !poll.closed);
    if (open) return show(open);
    const justClosed = shownId && polls.find((poll) => poll.id === shownId && poll.closed);
    if (!justClosed) return hide();
    // Votes can't change once closed, so a later update leaves the result and its timer alone.
    if (layer.dataset.state === "closed") return;
    show(justClosed);
    hideTimer = setTimeout(hide, RESULT_SHOWN_MS);
  };

  function show(poll) {
    clearTimeout(hideTimer);
    shownId = poll.id;
    layer.dataset.state = poll.closed ? "closed" : "open";
    layer.hidden = false;
    const top = Math.max(...poll.options.map((option) => option.votes));
    const question = Object.assign(document.createElement("p"), { className: "poll-screen-question", textContent: poll.question });
    const options = document.createElement("ol");
    options.className = "poll-screen-options";
    options.append(...poll.options.map((option, index) => (poll.kind === "question" ? answerRow(poll, option, index) : optionRow(poll, option, top))));
    const note = Object.assign(document.createElement("p"), {
      className: "poll-screen-note",
      textContent: noteText(poll),
    });
    const why = poll.closed && poll.answer?.explanation;
    layer.replaceChildren(question, options, ...(why ? [Object.assign(document.createElement("p"), { className: "poll-screen-why", textContent: why })] : []), note);
  }

  function noteText(poll) {
    if (poll.kind === "question") return `${poll.closed ? "Question closed" : "Answer on your phone"} · ${poll.totalVotes} answered`;
    const votes = poll.totalVotes === 1 ? "1 vote" : `${poll.totalVotes} votes`;
    return `${poll.closed ? "Poll closed" : "Vote on your phone"} · ${votes}`;
  }

  function answerRow(poll, option, index) {
    const row = document.createElement("li");
    const right = poll.closed && poll.answer?.option === index;
    row.className = right ? "poll-screen-option is-right" : "poll-screen-option";
    row.append(Object.assign(document.createElement("span"), { className: "poll-screen-text", textContent: `${String.fromCharCode(65 + index)}. ${option.text}` }));
    if (poll.closed) row.append(Object.assign(document.createElement("span"), { className: "poll-screen-count", textContent: String(option.votes) }));
    return row;
  }

  function optionRow(poll, option, top) {
    const row = document.createElement("li");
    const winner = poll.closed && top > 0 && option.votes === top;
    row.className = winner ? "poll-screen-option is-winner" : "poll-screen-option";
    const share = poll.totalVotes === 0 ? 0 : Math.round((option.votes / poll.totalVotes) * 100);
    row.style.setProperty("--share", `${share}%`);
    row.append(
      Object.assign(document.createElement("span"), { className: "poll-screen-text", textContent: option.text }),
      Object.assign(document.createElement("span"), { className: "poll-screen-count", textContent: String(option.votes) }),
    );
    return row;
  }

  function hide() {
    clearTimeout(hideTimer);
    shownId = null;
    layer.hidden = true;
    delete layer.dataset.state;
    layer.replaceChildren();
  }
}
