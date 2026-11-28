import { CONTEXT_IMPORT_PAGE_MAX_CHARS } from "@codefactory/contracts";
import { z } from "zod";
import type { BrowserService } from "../../browser/browser-service";

/**
 * Reading the page a collector has open (§12.7). The server takes the text from the session's
 * browser itself, so what is stored, written from and checked against is what the browser
 * rendered: an agent never retypes a page. Read in pieces, because one browser answer is
 * size-capped.
 */

/** The open page as read from the browser: where it is and its visible text. */
export interface ReadPage {
  url: string;
  title: string;
  text: string;
  /** The page holds more text than was read. */
  truncated: boolean;
}

export type PageReader = (sessionId: string) => Promise<ReadPage>;

const Piece = z.object({
  url: z.string(),
  title: z.string(),
  total: z.int().nonnegative(),
  text: z.string(),
});

/** Characters asked for at once; halved when the browser cuts its answer. */
const PIECE = 6_000;
const SMALLEST_PIECE = 400;

/**
 * The page's main text (`main`, `article` or `[role=main]`, when one of them holds at least
 * half of what the body does, so page chrome is left out without losing content), a slice of it.
 */
function expression(from: number, to: number): string {
  return `(() => {
  const body = (document.body && document.body.innerText) || "";
  let best = "";
  for (const el of document.querySelectorAll("main, article, [role=main]")) {
    const t = el.innerText || "";
    if (t.length > best.length) best = t;
  }
  const text = best.length * 2 >= body.length ? best : body;
  return {
    url: location.href,
    title: document.title || "",
    total: text.length,
    text: text.slice(${from}, ${to}),
  };
})()`;
}

type Evaluate = (expression: string) => Promise<{ json: string; truncated: boolean }>;

/** Read the open page through `evaluate`, piece by piece, up to the page size cap. */
export async function readPageWith(evaluate: Evaluate): Promise<ReadPage> {
  let text = "";
  let url = "";
  let title = "";
  let total = 0;
  let size = PIECE;
  while (text.length < CONTEXT_IMPORT_PAGE_MAX_CHARS) {
    const from = text.length;
    const answer = await evaluate(expression(from, from + size));
    if (answer.truncated) {
      // Text that takes many bytes a character: ask for less at once.
      if (size <= SMALLEST_PIECE) throw new Error("The page's text can't be read");
      size = Math.floor(size / 2);
      continue;
    }
    const piece = Piece.parse(JSON.parse(answer.json));
    // The tab moved on while reading: what was read belongs to no single page.
    if (from > 0 && piece.url !== url) throw new Error("The page changed while it was read");
    ({ url, title, total } = piece);
    text += piece.text;
    if (piece.text.length === 0 || text.length >= total) break;
  }
  return { url, title, text, truncated: total > text.length };
}

/** The reader over the session browser (§12.2): each session reads only its own tabs. */
export function browserPageReader(browser: Pick<BrowserService, "agentCommand">): PageReader {
  return (sessionId) =>
    readPageWith((expr) =>
      browser.agentCommand({ name: "browser.evaluate", sessionId, expression: expr }),
    );
}
