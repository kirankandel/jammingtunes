// Counts a quiz down on screen. The server decides when time is up; this only shows it, allowing for
// a phone whose clock is wrong.

const WORDS = {
  starting: (seconds) => `Starts in ${seconds}`,
  question: (seconds) => (seconds === 1 ? "1 second left" : `${seconds} seconds left`),
  next: (seconds) => `Next question in ${seconds}`,
  results: (seconds) => `Results in ${seconds}`,
  closing: (seconds) => (seconds <= 60 ? "Closes in under a minute" : `Closes in ${duration(Math.ceil(seconds / 60))}`),
};

function duration(minutes) {
  const hours = Math.floor(minutes / 60);
  return [hours && `${hours} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(" ");
}

let serverAhead = 0;

/** @param {number} now  the server's clock, sent with every update */
export function setServerTime(now) {
  serverAhead = now - Date.now();
  tick();
}

/** @param {{ phase: string, endsAt: number, index?: number, count?: number }} quiz  index and count: only for the "answer" phase */
export function countdown(quiz) {
  const element = document.createElement("span");
  const last = quiz.index === quiz.count - 1;
  element.dataset.countdown = quiz.phase === "answer" ? (last ? "results" : "next") : quiz.phase;
  element.dataset.endsAt = String(quiz.endsAt);
  write(element);
  return element;
}

function write(element) {
  const seconds = Math.max(0, Math.ceil((Number(element.dataset.endsAt) - Date.now() - serverAhead) / 1000));
  const text = WORDS[element.dataset.countdown](seconds);
  if (element.textContent !== text) element.textContent = text;
}

function tick() {
  for (const element of document.querySelectorAll("[data-countdown]")) write(element);
}

setInterval(tick, 250);
