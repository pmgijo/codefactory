import { type InterviewQuestion, optionLetter } from "./factory-interview";

/**
 * Answers to an interview read from a trusted issue reply (§7.4): `1: B` and
 * `2: a header row only` are read by code, here; a looser reply goes to the utility model.
 */

/** One answer read from an issue reply: an option, or a typed answer. */
export interface ParsedReplyAnswer {
  questionId: string;
  option: number | null;
  text: string;
}

const REPLY_LINE = /^\s*(?:q(?:uestion)?\s*)?(\d{1,2})\s*[:.)-]\s*(.+?)\s*$/i;
const LETTER = /^([a-z])[).]?$/i;

/**
 * An issue reply read by code (§7.4): every line that isn't blank or a quote is `N: answer`, where
 * N numbers a question (1 is `q1`) and the answer is an option's letter (`B`) or text. Null when
 * the reply isn't in that form (a looser reply goes to the utility model) or answers nothing.
 */
export function parseInterviewReply(
  body: string,
  questions: ReadonlyArray<Pick<InterviewQuestion, "id" | "options">>,
): ParsedReplyAnswer[] | null {
  const lines = body
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith(">"));
  if (lines.length === 0) return null;
  const answers = new Map<string, ParsedReplyAnswer>();
  for (const line of lines) {
    const m = REPLY_LINE.exec(line);
    const question = m ? questions[Number(m[1]) - 1] : undefined;
    if (!m || !question) return null;
    const value = (m[2] ?? "").trim();
    const letter = LETTER.exec(value);
    const index = letter ? (letter[1] ?? "A").toUpperCase().charCodeAt(0) - 65 : -1;
    if (letter && index < question.options.length) {
      const text = question.options[index] ?? value;
      answers.set(question.id, { questionId: question.id, option: index, text });
    } else {
      answers.set(question.id, { questionId: question.id, option: null, text: value });
    }
  }
  return answers.size > 0 ? [...answers.values()] : null;
}

/** "1 B, 2 a header row only": answers as the issue is told they were read. */
export function readingText(
  answers: readonly ParsedReplyAnswer[],
  questions: ReadonlyArray<Pick<InterviewQuestion, "id">>,
): string {
  return answers
    .map((a) => {
      const n = questions.findIndex((q) => q.id === a.questionId) + 1;
      return `${n} ${a.option !== null ? optionLetter(a.option) : a.text}`;
    })
    .join(", ")
    .slice(0, 1_000);
}
