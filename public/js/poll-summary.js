// The words for a closed poll or question, as one person sees it.

export const optionLetter = (index) => String.fromCharCode(65 + index);

export function lettered(poll, index) {
  return `${optionLetter(index)}. ${poll.options[index].text}`;
}

export function sharePercent(votes, total) {
  return total === 0 ? 0 : Math.round((votes / total) * 100);
}

export function summarisePoll(poll) {
  if (poll.kind === "quiz" || poll.kind === "open-quiz") return summariseQuiz(poll);
  if (poll.answer) return summariseQuestion(poll, poll.answer.option);
  if (poll.totalVotes === 0) return "No votes";
  const top = Math.max(...poll.options.map((option) => option.votes));
  const winners = poll.options.filter((option) => option.votes === top).map((option) => option.text);
  if (winners.length === 1) return `${winners[0]} won with ${sharePercent(top, poll.totalVotes)}%`;
  return `Tie: ${winners.slice(0, -1).join(", ")} and ${winners.at(-1)}`;
}

function summariseQuestion(poll, right) {
  if (poll.myVote === right) return "You got it right";
  return `${poll.myVote === null ? "The answer was" : "Not quite, it was"} ${lettered(poll, right)}`;
}

/** "Olivia wins with 5 of 5", for the top of a finished quiz. */
export function quizHeadline(quiz) {
  const [winner] = quiz.standings;
  if (!winner || winner.points === 0) return "Nobody scored";
  return `${winner.isMe ? "You win" : `${winner.name} wins`} with ${winner.points} of ${quiz.count}`;
}

function summariseQuiz(quiz) {
  const [winner] = quiz.standings;
  if (!winner || winner.points === 0) return "Nobody scored";
  if (winner.isMe) return `You won with ${winner.points} of ${quiz.count}`;
  const place = quiz.standings.findIndex((entry) => entry.isMe) + 1;
  return place === 0 ? `${winner.name} won with ${winner.points} of ${quiz.count}` : `${winner.name} won, you came ${ordinal(place)}`;
}

function ordinal(place) {
  const suffix = { one: "st", two: "nd", few: "rd", other: "th" }[new Intl.PluralRules("en", { type: "ordinal" }).select(place)];
  return `${place}${suffix}`;
}
