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
  const message = turn?.status === "failed" ? turn.error?.message : s.startError?.message;
  const line = message
    ?.split("\n")
    .find((l) => l.trim() !== "")
    ?.trim();
  if (!line) return null;
  const text = line.replace(/\.$/, "");
  return text.length > MAX_ERROR_CHARS ? `${text.slice(0, MAX_ERROR_CHARS - 1)}…` : text;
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
