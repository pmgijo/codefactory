import type { Session } from "@codefactory/contracts";
import type { SessionRepo } from "../sessions/repo";
import type { ProviderCause } from "./availability";

/**
 * Why a factory session failed, in a few words for the item's reason (§10.1): the step a person
 * sees as "Stopped at Reproduce" says what stopped it, such as its provider rejecting the key,
 * not only that its session failed.
 */

/** How much of a provider's error message an item's reason keeps. */
const MAX_ERROR_CHARS = 200;

/** The error of the session's last root turn, when that turn failed: its first line, shortened. */
export function lastTurnError(
  repo: Pick<SessionRepo, "rootTurnIds" | "turn">,
  s: Session,
): string | null {
  const last = repo.rootTurnIds(s).at(-1);
  const turn = last ? repo.turn(s.id, last) : null;
  const error = turn?.status === "failed" ? turn.error : s.startError;
  const line = firstLine(error?.message);
  if (!line) return null;
  // An agent that exited says only that ("GitHub Copilot exited (code 1)"): what it printed last
  // (the error's detail, its stderr) says why, such as a proxy or certificate error.
  const said = /\bexited\b/.test(line) ? lastLine(error?.detail) : null;
  const text = redact(said ? `${line.replace(/\.$/, "")}: ${said}` : line).replace(/\.$/, "");
  return text.length > MAX_ERROR_CHARS ? `${text.slice(0, MAX_ERROR_CHARS - 1)}…` : text;
}

function firstLine(text: string | undefined): string | null {
  return (
    text
      ?.split("\n")
      .find((l) => l.trim() !== "")
      ?.trim() ?? null
  );
}

function lastLine(text: string | undefined): string | null {
  const lines = text?.split("\n").map((l) => l.trim()) ?? [];
  return lines.filter((l) => l !== "").at(-1) ?? null;
}

/** What looks like a credential in what an agent printed: never kept on the item. */
const TOKEN = /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|sk-[\w-]{16,})/g;
const ASSIGNED = /\b(bearer)\s+\S+|\b(token|key|password|secret)\s*[=:]\s*\S+/gi;

function redact(text: string): string {
  return text
    .replace(TOKEN, "[redacted]")
    .replace(ASSIGNED, (_m, bearer?: string, name?: string) => `${bearer ?? name} [redacted]`);
}

/**
 * `reason` with what stopped the session after it: "…: Claude Code is not signed in (API Error:
 * 401 …)", or the turn's error alone. `reason` as it is when nothing is known.
 */
export function withFailureDetail(
  reason: string,
  repo: Pick<SessionRepo, "rootTurnIds" | "turn">,
  s: Session,
  provider: { name: string; cause: ProviderCause | null },
): string {
  const error = lastTurnError(repo, s);
  const { name, cause } = provider;
  if (cause) return `${reason}: ${name} is ${cause.reason}${error ? ` (${error})` : ""}`;
  return error ? `${reason}: ${error}` : reason;
}
