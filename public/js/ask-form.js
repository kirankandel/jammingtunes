// The "Ask the room" form: a poll, a question with a right answer, or a quiz of several questions.
// A quiz is written one question at a time in the same fields; the others wait in drafts.

import { keepQuiz, labelFor, loadQuizzes } from "./kept-quizzes.js";
import { quizPaste } from "./quiz-paste.js";

// Mirrors server/polls.ts and server/quiz.ts; the server checks them again.
const MAX_QUESTION_LENGTH = 120;
const MAX_OPTION_LENGTH = 60;
const MAX_EXPLANATION_LENGTH = 200;
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 4;
const MIN_QUIZ_QUESTIONS = 2;
const MAX_QUIZ_QUESTIONS = 10;
const DURATIONS = [
  { label: "2 minutes", value: "2" },
  { label: "5 minutes", value: "5" },
  { label: "10 minutes", value: "10" },
  { label: "Until closed", value: "" },
];
const DEFAULT_DURATION = "5";
const QUESTION_TIMES = [
  { label: "10 seconds", value: "10" },
  { label: "15 seconds", value: "15" },
  { label: "20 seconds", value: "20" },
  { label: "30 seconds", value: "30" },
];
const DEFAULT_QUESTION_TIME = "20";
// Nobody is watching someone who plays alone, so there's less time to look the answer up.
const DEFAULT_OPEN_QUESTION_TIME = "15";
const LIVE = "live";
const UNTIL_CLOSED = "until-closed";
const QUIZ_TIMINGS = [
  { label: "Live, all together", value: LIVE },
  { label: "Within 10 minutes", value: "10" },
  { label: "Within 15 minutes", value: "15" },
  { label: "Within 30 minutes", value: "30" },
  { label: "Within 1 hour", value: "60" },
  { label: "Within 2 hours", value: "120" },
  { label: "Until it's closed", value: UNTIL_CLOSED },
];

const KINDS = {
  poll: { submit: "Start poll", placeholder: "What should we play next?" },
  question: { submit: "Ask question", placeholder: "Which band recorded Bohemian Rhapsody?" },
  quiz: { submit: "Start quiz", placeholder: "Which band recorded Bohemian Rhapsody?" },
};

/** A problem with one question of a quiz, so the form can go to it. */
class DraftError extends Error {
  constructor(index, message) {
    super(message);
    this.index = index;
  }
}

/** @param {string} startUrl  @returns {() => void} opens the form */
export function attachAskForm(startUrl) {
  let form = null;
  return function openForm() {
    form ??= buildForm(startUrl);
    form.refreshEarlier();
    form.dialog.showModal();
    form.question.focus();
  };
}

function buildForm(startUrl) {
  const dialog = document.createElement("dialog");
  dialog.className = "invite app-dialog poll-dialog";
  dialog.setAttribute("aria-labelledby", "poll-dialog-title");
  const element = document.createElement("form");
  element.noValidate = true;
  const title = Object.assign(document.createElement("p"), { className: "invite-title app-dialog-title", id: "poll-dialog-title", textContent: "Ask the room" });
  const kinds = kindSwitch(showKind);
  const earlier = choice("Start from", [], "");
  const paste = quizPaste({ countWritten, onRead: usePasted, onPick: goTo });
  const steps = quizSteps({ onBack: () => goTo(at - 1), onNext: addOrGoNext, onRemove: removeDraft });
  const question = field("Question", { maxLength: MAX_QUESTION_LENGTH, placeholder: "" });
  const options = Array.from({ length: MAX_OPTIONS }, (_, i) => optionField(i));
  const explanation = field("Why it's right (optional)", { maxLength: MAX_EXPLANATION_LENGTH, placeholder: "Shown with the answer" });
  const duration = choice("Open for", DURATIONS, DEFAULT_DURATION);
  const timing = choice("When people play", QUIZ_TIMINGS, LIVE);
  const questionTime = choice("Time for each question", QUESTION_TIMES, DEFAULT_QUESTION_TIME);
  const status = Object.assign(document.createElement("p"), { className: "add-message", hidden: true });
  status.setAttribute("role", "status");
  status.dataset.tone = "error";
  const actions = document.createElement("div");
  actions.className = "app-dialog-actions";
  const cancel = Object.assign(document.createElement("button"), { type: "button", className: "invite-button", textContent: "Cancel" });
  const submit = Object.assign(document.createElement("button"), { type: "submit", className: "invite-button invite-button-primary" });
  actions.append(cancel, submit);
  element.append(title, kinds.group, earlier.label, paste.box, paste.review, steps.heading, question.label, ...options.map((option) => option.row), explanation.label, steps.buttons, duration.label, timing.label, questionTime.label, status, actions);
  dialog.append(element);
  document.body.append(dialog);

  let drafts = [blankDraft()];
  let at = 0;
  let keptQuizzes = [];
  // What was being written before an earlier quiz was picked, to go back to.
  let unfinished = null;
  showKind("poll");

  const isQuiz = () => element.dataset.kind === "quiz";

  function showKind(kind) {
    element.dataset.kind = kind;
    kinds.select(kind);
    question.input.placeholder = KINDS[kind].placeholder;
    submit.textContent = KINDS[kind].submit;
    for (const option of options) option.mark.hidden = kind === "poll";
    explanation.label.hidden = kind === "poll";
    duration.label.hidden = kind === "quiz";
    timing.label.hidden = kind !== "quiz";
    questionTime.label.hidden = kind !== "quiz";
    earlier.label.hidden = kind !== "quiz" || keptQuizzes.length === 0;
    steps.show(kind === "quiz", at, drafts.length);
    paste.show(kind === "quiz", drafts);
    status.hidden = true;
  }

  function countWritten() {
    drafts[at] = readFields();
    return drafts.filter((draft) => !isBlank(draft)).length;
  }

  function usePasted({ drafts: pasted, seconds, minutes }) {
    drafts = pasted;
    unfinished = null;
    earlier.select.value = "";
    // Times the form doesn't offer are left as they were.
    if (minutes !== undefined) pick(timing.select, minutes === null ? UNTIL_CLOSED : String(minutes));
    if (seconds !== null) pick(questionTime.select, String(seconds));
    show(0);
  }

  // The form's fields and the question they hold.
  function readFields() {
    const right = options.findIndex((option) => option.right.checked);
    return { question: question.input.value, options: options.map((option) => option.input.value), right: right === -1 ? null : right, explanation: explanation.input.value };
  }

  function fillFields(draft) {
    question.input.value = draft.question;
    explanation.input.value = draft.explanation;
    for (const [index, option] of options.entries()) {
      option.input.value = draft.options[index];
      option.right.checked = draft.right === index;
    }
  }

  function goTo(index) {
    drafts[at] = readFields();
    show(index);
  }

  function show(index) {
    at = index;
    fillFields(drafts[at]);
    steps.show(true, at, drafts.length);
    paste.show(true, drafts);
    status.hidden = true;
    question.input.focus();
  }

  function addOrGoNext() {
    if (at === drafts.length - 1) {
      if (drafts.length === MAX_QUIZ_QUESTIONS) return;
      drafts.push(blankDraft());
    }
    goTo(at + 1);
  }

  function removeDraft() {
    drafts.splice(at, 1);
    show(Math.min(at, drafts.length - 1));
  }

  function refreshEarlier() {
    // Reopened on a quiz that's still being written: leave it be.
    if (earlier.select.value !== "") return;
    keptQuizzes = loadQuizzes();
    const names = [{ label: "A new quiz", value: "" }, ...keptQuizzes.map((quiz, index) => ({ label: labelFor(quiz), value: String(index) }))];
    earlier.select.replaceChildren(...names.map(({ label, value }) => new Option(label, value)));
    showKind(element.dataset.kind);
  }

  function startFrom(value) {
    drafts[at] = readFields();
    unfinished ??= drafts;
    if (value === "") {
      drafts = unfinished;
      unfinished = null;
    } else {
      const quiz = keptQuizzes[Number(value)];
      drafts = structuredClone(quiz.drafts);
      questionTime.select.value = quiz.seconds;
    }
    show(0);
  }

  function readRequest() {
    if (!isQuiz()) {
      const { right, ...asked } = readFields();
      const single = toQuestion({ ...asked, right }, element.dataset.kind === "question");
      return { ...single, minutes: duration.select.value ? Number(duration.select.value) : null };
    }
    drafts[at] = readFields();
    // One added and never filled in isn't a mistake.
    const written = drafts.filter((draft) => !isBlank(draft));
    if (written.length > 0) {
      at = Math.max(0, written.indexOf(drafts[at]));
      drafts = written;
      fillFields(drafts[at]);
      steps.show(true, at, drafts.length);
    }
    for (const [index, draft] of drafts.entries()) checkDraft(draft, index);
    if (drafts.length < MIN_QUIZ_QUESTIONS) throw new Error("A quiz needs at least 2 questions. Add another.");
    return { questions: drafts.map((draft) => toQuestion(draft, true)), seconds: Number(questionTime.select.value), ...openFor(timing.select.value) };
  }

  function reset() {
    element.reset();
    duration.select.value = DEFAULT_DURATION;
    timing.select.value = LIVE;
    questionTime.select.value = DEFAULT_QUESTION_TIME;
    earlier.select.value = "";
    unfinished = null;
    paste.reset();
    drafts = [blankDraft()];
    at = 0;
    showKind(element.dataset.kind);
  }

  // So the list of right answers never disagrees with the fields below it.
  element.addEventListener("change", () => {
    if (!isQuiz()) return;
    drafts[at] = readFields();
    paste.show(true, drafts);
  });
  timing.select.addEventListener("change", () => {
    questionTime.select.value = timing.select.value === LIVE ? DEFAULT_QUESTION_TIME : DEFAULT_OPEN_QUESTION_TIME;
  });
  earlier.select.addEventListener("change", () => startFrom(earlier.select.value));
  cancel.addEventListener("click", () => dialog.close());
  // Enter would start the quiz while it's still being written.
  element.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing || !isQuiz() || !event.target.matches("input[type=text]")) return;
    event.preventDefault();
    addOrGoNext();
  });
  element.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    status.hidden = true;
    try {
      const response = await fetch(startUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(readRequest()),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "That didn't start.");
      if (isQuiz()) keepQuiz({ drafts, seconds: questionTime.select.value });
      reset();
      dialog.close();
    } catch (error) {
      console.error(error);
      if (error instanceof DraftError && error.index !== at) goTo(error.index);
      status.textContent = error instanceof Error ? error.message : "That didn't start.";
      status.hidden = false;
      status.scrollIntoView({ block: "nearest" });
    } finally {
      submit.disabled = false;
    }
  });
  return { dialog, question: question.input, refreshEarlier };
}

// A live quiz sends no minutes; null keeps an open one going until it's closed.
function openFor(timing) {
  if (timing === LIVE) return {};
  return { minutes: timing === UNTIL_CLOSED ? null : Number(timing) };
}

function pick(select, value) {
  if ([...select.options].some((option) => option.value === value)) select.value = value;
}

const blankDraft = () => ({ question: "", options: Array(MAX_OPTIONS).fill(""), right: null, explanation: "" });

const isBlank = (draft) => !draft.question.trim() && draft.options.every((option) => !option.trim());

function checkDraft(draft, index) {
  if (!draft.question.trim()) throw new DraftError(index, `Question ${index + 1} needs its text.`);
  if (draft.options.filter((option) => option.trim()).length < MIN_OPTIONS) throw new DraftError(index, `Question ${index + 1} needs at least 2 options.`);
  if (draft.right === null || !draft.options[draft.right].trim()) throw new DraftError(index, `Mark which option is right for question ${index + 1}.`);
}

// Blank options are left out, so the right one is counted among those that are filled in.
function toQuestion(draft, asksForAnswer) {
  const filled = draft.options.map((text, index) => ({ text, right: index === draft.right })).filter((option) => option.text.trim());
  const option = filled.findIndex((candidate) => candidate.right);
  if (asksForAnswer && option === -1) throw new Error("Mark which option is right.");
  return { question: draft.question, options: filled.map(({ text }) => text), answer: asksForAnswer ? { option, explanation: draft.explanation } : null };
}

// "Question 2 of 3" above the fields, and the buttons to move between them below.
function quizSteps({ onBack, onNext, onRemove }) {
  const heading = Object.assign(document.createElement("div"), { className: "quiz-form-step" });
  const count = document.createElement("span");
  const remove = Object.assign(document.createElement("button"), { type: "button", className: "text-button", textContent: "Remove this one" });
  heading.append(count, remove);
  const buttons = Object.assign(document.createElement("div"), { className: "quiz-form-buttons" });
  const back = Object.assign(document.createElement("button"), { type: "button", className: "chip", textContent: "Back" });
  const next = Object.assign(document.createElement("button"), { type: "button", className: "chip" });
  buttons.append(back, next);
  remove.addEventListener("click", onRemove);
  back.addEventListener("click", onBack);
  next.addEventListener("click", onNext);
  return {
    heading,
    buttons,
    show(visible, index, total) {
      heading.hidden = !visible;
      buttons.hidden = !visible;
      count.textContent = `Question ${index + 1} of ${total}`;
      remove.hidden = total === 1;
      back.hidden = index === 0;
      const last = index === total - 1;
      next.textContent = last ? "Add another question" : "Next question";
      next.hidden = last && total === MAX_QUIZ_QUESTIONS;
    },
  };
}

function choice(text, choices, selected) {
  const select = document.createElement("select");
  select.className = "app-dialog-field";
  select.append(...choices.map(({ label, value }) => Object.assign(document.createElement("option"), { textContent: label, value, selected: value === selected })));
  return { select, label: labelled(text, select) };
}

function kindSwitch(onChange) {
  const group = Object.assign(document.createElement("div"), { className: "poll-kinds" });
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "What to ask");
  const buttons = [
    ["poll", "Poll"],
    ["question", "Question"],
    ["quiz", "Quiz"],
  ].map(([kind, label]) => {
    const button = Object.assign(document.createElement("button"), { type: "button", className: "chip", textContent: label });
    button.dataset.kind = kind;
    button.addEventListener("click", () => onChange(kind));
    return button;
  });
  group.append(...buttons);
  return { group, select: (kind) => buttons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.kind === kind))) };
}

// An option's text and, for a question, the mark that says it's the right one.
function optionField(index) {
  const { input, label } = field(`Option ${index + 1}`, { maxLength: MAX_OPTION_LENGTH, placeholder: index < 2 ? "Required" : "Optional" });
  const right = Object.assign(document.createElement("input"), { type: "radio", name: "poll-right-option" });
  const mark = Object.assign(document.createElement("label"), { className: "poll-right-mark" });
  // The mark says what a tap will do, then what it did.
  mark.append(
    right,
    Object.assign(document.createElement("span"), { className: "poll-right-todo", textContent: "Mark right" }),
    Object.assign(document.createElement("span"), { className: "poll-right-done", textContent: "Right" }),
  );
  right.setAttribute("aria-label", `Option ${index + 1} is right`);
  const row = Object.assign(document.createElement("div"), { className: "poll-option-field" });
  row.append(label, mark);
  return { input, right, mark, row };
}

function field(text, { maxLength, placeholder }) {
  const input = Object.assign(document.createElement("input"), { className: "app-dialog-field", type: "text", maxLength, placeholder, autocomplete: "off" });
  return { input, label: labelled(text, input) };
}

function labelled(text, control) {
  const label = document.createElement("label");
  label.className = "poll-field";
  label.append(Object.assign(document.createElement("span"), { className: "poll-field-label", textContent: text }), control);
  return label;
}
