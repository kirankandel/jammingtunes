// Turns a pasted quiz, as plain text or JSON, into the drafts the quiz form works with.
// A right answer that isn't clear is left unmarked rather than guessed.

// Mirrors server/polls.ts and server/quiz.ts; the server checks them again.
const MAX_QUESTION_LENGTH = 120;
const MAX_OPTION_LENGTH = 60;
const MAX_EXPLANATION_LENGTH = 200;
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 4;
const MAX_QUIZ_QUESTIONS = 10;

const LETTERED = /^\(?([a-z])[).:]\s*(.+)$/i;
const BULLET = /^[-•]\s+/;
const NUMBERED = /^(?:question\s*|q\s*)?\d+\s*[).:]\s+|^q(?:uestion)?\s*[:.]\s*/i;
const ANSWER = /^(?:correct\s+|right\s+)?(?:answer|ans)\s*(?:is\s*)?[:=-]\s*(.+)$/i;
const WHY = /^(?:why|explanation|because)\s*[:=-]\s*(.+)$/i;
const MARKED_BEFORE = /^(?:\*|✓|✔|✅|\[x\])\s*/i;
const MARKED_AFTER = /\s*(?:\*|✓|✔|✅|\[x\]|\((?:correct|right|answer)\))$/i;

/**
 * @param {string} pasted
 * @returns {{ drafts: object[], seconds: number | null, minutes: number | null | undefined }}
 * @throws {Error} saying what to fix
 */
export function readQuiz(pasted) {
  // Answers from an AI often arrive inside a code block.
  const text = pasted.replace(/^\s*```.*$/gm, "").trim();
  if (!text) throw new Error("Paste the questions first.");
  const { questions, seconds = null, minutes } = /^[[{]/.test(text) && !/^\[x\]/i.test(text) ? fromJson(text) : { questions: fromText(text) };
  if (questions.length === 0) throw new Error("No questions found. Put each question on its own line, with its options below.");
  if (questions.length > MAX_QUIZ_QUESTIONS) throw new Error(`A quiz has up to ${MAX_QUIZ_QUESTIONS} questions, and this has ${questions.length}.`);
  return { drafts: questions.map(toDraft), seconds, minutes };
}

// --- Plain text ---

function fromText(text) {
  const questions = [];
  let current = null;
  let afterBlank = true;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replaceAll("**", "").replace(/^#+\s*/, "").trim();
    if (!line) {
      afterBlank = true;
      continue;
    }
    const answer = ANSWER.exec(line)?.[1];
    const why = WHY.exec(line)?.[1];
    if (current && answer) current.answer = answer;
    else if (current && why) current.explanation = why;
    else if (!current || startsQuestion(line, current, afterBlank)) {
      current = { question: line.replace(NUMBERED, ""), lines: [], answer: null, explanation: "" };
      questions.push(current);
    } else current.lines.push(line);
    afterBlank = false;
  }
  return questions.map(({ lines, ...rest }) => ({ ...rest, ...readOptions(lines) }));
}

function startsQuestion(line, { lines }, afterBlank) {
  if (lines.length === 0) return false;
  // Some leave a blank line between the options too.
  if (isNextOption(line, lines)) return false;
  return afterBlank || NUMBERED.test(line);
}

function isNextOption(line, lines) {
  const bare = line.replace(MARKED_BEFORE, "");
  if (BULLET.test(bare)) return true;
  return LETTERED.exec(bare)?.[1].toLowerCase() === letterOf(lines.length);
}

function readOptions(lines) {
  // With a star before every line they're bullets, and say nothing about which is right.
  const allStarred = lines.length > 1 && lines.every((line) => MARKED_BEFORE.test(line));
  const marked = [];
  const bare = lines.map((line, index) => {
    const unmarked = line.replace(MARKED_BEFORE, "").replace(BULLET, "").replace(MARKED_BEFORE, "").replace(MARKED_AFTER, "");
    const isMarked = MARKED_AFTER.test(line) || (!allStarred && MARKED_BEFORE.test(line.replace(BULLET, "")));
    if (isMarked) marked.push(index);
    return unmarked.trim();
  });
  // Only when they all run A, B, C: otherwise "A. R. Rahman" would lose its first letter.
  const isLettered = bare.every((line, index) => LETTERED.exec(line)?.[1].toLowerCase() === letterOf(index));
  return { options: isLettered ? bare.map((line) => LETTERED.exec(line)[2].trim()) : bare, marked };
}

// --- JSON ---

function fromJson(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new Error(`That looks like JSON, but it can't be read: ${error.message}`);
  }
  const { questions, seconds, minutes } = Array.isArray(json) ? { questions: json } : json;
  if (!Array.isArray(questions)) throw new Error('The JSON needs a "questions" list.');
  return { questions: questions.map(fromJsonQuestion), seconds, minutes };
}

function fromJsonQuestion(entry, index) {
  const { question, options, answer, correct = answer, explanation, why = explanation } = entry ?? {};
  if (typeof question !== "string" || !Array.isArray(options)) throw new Error(`Question ${index + 1} needs a "question" and an "options" list.`);
  const marked = options.flatMap((option, at) => (option?.correct === true || option?.right === true ? [at] : []));
  // The shape the server takes: the answer's place in the list, from 0.
  const isPlaced = typeof correct === "object" && correct !== null;
  if (isPlaced && Number.isInteger(correct.option)) marked.push(correct.option);
  return {
    question,
    options: options.map((option) => String(option?.text ?? option).trim()),
    marked,
    answer: isPlaced || correct === undefined || correct === null ? null : String(correct),
    // A plain number may count from 0 or 1, so it only counts when it's one of the options.
    isNumber: typeof correct === "number",
    explanation: String((isPlaced ? correct.explanation : undefined) ?? why ?? ""),
  };
}

// --- Both ---

function toDraft({ question, options, marked, answer, isNumber = false, explanation }, index) {
  const name = `Question ${index + 1}`;
  const text = question.trim();
  if (!text) throw new Error(`${name} needs its text.`);
  if (text.length > MAX_QUESTION_LENGTH) throw new Error(`${name} is too long: ${text.length} characters, and ${MAX_QUESTION_LENGTH} fit.`);
  if (options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) throw new Error(`${name} needs ${MIN_OPTIONS} to ${MAX_OPTIONS} options, and it has ${options.length}.`);
  const long = options.find((option) => option.length > MAX_OPTION_LENGTH);
  if (long) throw new Error(`An option in question ${index + 1} is over ${MAX_OPTION_LENGTH} characters: "${long.slice(0, 30)}..."`);
  if (explanation.trim().length > MAX_EXPLANATION_LENGTH) throw new Error(`The explanation in question ${index + 1} is over ${MAX_EXPLANATION_LENGTH} characters.`);
  const right = answer === null ? marked : [findAnswer(answer, options, isNumber)];
  return {
    question: text,
    options: Array.from({ length: MAX_OPTIONS }, (_, at) => options[at] ?? ""),
    right: right.length === 1 && options[right[0]] !== undefined ? right[0] : null,
    explanation: explanation.trim(),
  };
}

// "Arijit Singh", "C" or "C) Arijit Singh". The text goes first, since an option can be just a letter or a number.
function findAnswer(answer, options, isNumber) {
  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const wanted = answer.trim().replace(/\.$/, "");
  const byText = options.findIndex((option) => same(option, answer) || same(option, wanted));
  if (byText !== -1 || isNumber) return byText;
  const lettered = LETTERED.exec(wanted);
  const letter = (lettered?.[1] ?? wanted.replace(/^\(|\)$/g, "")).toLowerCase();
  const byLetter = options.findIndex((_, index) => letterOf(index) === letter);
  // A letter and a text that disagree can't both be right.
  return lettered && !same(options[byLetter] ?? "", lettered[2]) ? -1 : byLetter;
}

function letterOf(index) {
  return String.fromCharCode(97 + index);
}
