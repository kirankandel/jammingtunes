import { describe, expect, test } from "bun:test";
import { readQuiz } from "../public/js/quiz-text.js";

/** The right option's text for each question; null where none is marked. */
const answers = (text: string) => readQuiz(text).drafts.map(({ options, right }) => (right === null ? null : options[right]));
const json = (value: unknown) => JSON.stringify(value);

describe("a quiz pasted as text", () => {
  test("letters, a star or an answer line, and why it's right", () => {
    const { drafts } = readQuiz("1. Who sang Tum Hi Ho?\nA) Atif Aslam\nB) Arijit Singh *\nWhy: It made him a star.\n\n2. Largest planet?\nA) Mars\nB) Jupiter\nC) Venus\nAnswer: B");
    expect(drafts).toEqual([
      { question: "Who sang Tum Hi Ho?", options: ["Atif Aslam", "Arijit Singh", "", ""], right: 1, explanation: "It made him a star." },
      { question: "Largest planet?", options: ["Mars", "Jupiter", "Venus", ""], right: 1, explanation: "" },
    ]);
  });

  test("however the right one is marked", () => {
    for (const right of ["*B) Two", "B) Two*", "B) Two (correct)", "✓ B) Two", "B) Two ✅", "**B) Two** *"]) expect(answers(`Q?\nA) One\n${right}`)).toEqual(["Two"]);
    for (const answer of ["B", "b)", "(B)", "B) Two", "Two", "two."]) expect(answers(`Q?\nA) One\nB) Two\nAnswer: ${answer}`)).toEqual(["Two"]);
    expect(answers("Q?\n- One\n- Two *")).toEqual(["Two"]);
    expect(answers("Q?\nOne\n*Two")).toEqual(["Two"]);
  });

  test("unclear answers are left unmarked, not guessed", () => {
    for (const unclear of ["A) One\nB) Two", "*A) One\n*B) Two", "A) One *\nB) Two *", "A) One\nB) Two\nAnswer: Three", "A) One\nB) Two\nAnswer: D", "A) One\nB) Two\nAnswer: A) Two"]) {
      expect([unclear, answers(`Q?\n${unclear}`)]).toEqual([unclear, [null]]);
    }
  });

  test("an answer that's also a number or a letter is the option that says so", () => {
    expect(answers("How many strings?\nA) 3\nB) 4\nC) 5\nAnswer: 4")).toEqual(["4"]);
    expect(answers("Which vitamin?\nA) D\nB) A\nAnswer: A")).toEqual(["A"]);
  });

  test("names with initials keep them, and options may have blank lines between them", () => {
    expect(answers("Who composed Jai Ho?\nA. R. Rahman *\nPritam")).toEqual(["A. R. Rahman"]);
    expect(answers("Who composed Jai Ho?\nA) Pritam\nB) A. R. Rahman *")).toEqual(["A. R. Rahman"]);
    expect(answers("One?\n\nA) Yes *\n\nB) No\n\nTwo?\n\nA) Yes\n\nB) No *")).toEqual(["Yes", "No"]);
  });

  test("numbered questions need no blank line, and other scripts work", () => {
    expect(answers("1. One?\nA) Yes *\nB) No\n2. Two?\nA) Yes\nB) No *")).toEqual(["Yes", "No"]);
    expect(answers("राष्ट्रिय गानको संगीत कसले दिए?\nA) नारायण गोपाल\nB) अम्बर गुरुङ *")).toEqual(["अम्बर गुरुङ"]);
  });

  test("says what to fix", () => {
    const problems: [string, RegExp][] = [
      ["  ", /Paste the questions/],
      ["Just a question?", /Question 1 needs 2 to 4 options, and it has 0/],
      ["Q?\nA) 1\nB) 2\nC) 3\nD) 4\nE) 5", /it has 5/],
      [`${"x".repeat(121)}\nA) 1\nB) 2`, /Question 1 is too long/],
      [`Q?\nA) ${"x".repeat(61)}\nB) 2`, /option in question 1 is over 60/],
      [`Q?\nA) 1\nB) 2\nWhy: ${"x".repeat(201)}`, /explanation in question 1/],
      [Array(11).fill("Q?\nA) 1 *\nB) 2").join("\n\n"), /up to 10 questions, and this has 11/],
      ["[{", /can't be read/],
      ['{"quiz":1}', /"questions" list/],
      ["[null]", /Question 1 needs a "question"/],
    ];
    for (const [text, problem] of problems) expect(() => readQuiz(text)).toThrow(problem);
  });
});

describe("a quiz pasted as JSON", () => {
  const options = ["3", "4", "5"];

  test("the server's own shape, with its times, also from inside a code block", () => {
    const quiz = { questions: [{ question: "Q?", options, answer: { option: 1, explanation: "Count them." } }], seconds: 10, minutes: 10 };
    for (const text of [json(quiz), `\`\`\`json\n${json(quiz)}\n\`\`\``]) {
      expect(readQuiz(text)).toEqual({ drafts: [{ question: "Q?", options: ["3", "4", "5", ""], right: 1, explanation: "Count them." }], seconds: 10, minutes: 10 });
    }
  });

  test("a plain list, with the answer as text, a letter, or marked on the option", () => {
    const right = (entry: object) => answers(json([{ question: "Q?", options, ...entry }]));
    expect(right({ answer: "4" })).toEqual(["4"]);
    expect(right({ correct: "B" })).toEqual(["4"]);
    expect(right({ options: [{ text: "One" }, { text: "Two", correct: true }] })).toEqual(["Two"]);
  });

  test("a number that isn't an option may count from 0 or 1, so it's left unmarked", () => {
    const right = (answer: unknown) => answers(json([{ question: "Q?", options, answer }]));
    expect(right(4)).toEqual(["4"]);
    for (const unclear of [1, { option: 7 }, null]) expect(right(unclear)).toEqual([null]);
  });
});
