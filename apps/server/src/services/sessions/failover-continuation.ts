import type { Session } from "@codefactory/contracts";
import type { SessionRepo } from "./repo";

/**
 * The session that continues `session`'s work after provider failover handed it off (§8.1): the
 * newest handoff from it (`forkedFrom.kind` `handoff`) that isn't archived, while `session` is
 * stopped, as failover leaves it (a handoff a person makes leaves its source as it was). Its
 * provider mustn't be down (`down`). Undefined otherwise.
 *
 * A person's message to the stopped session goes there instead of reopening it on the provider
 * that failed, and a failure of the stopped session reuses it rather than starting another
 * handoff each time.
 */
export function failoverContinuation(
  repo: Pick<SessionRepo, "list">,
  session: Session,
  down: (provider: string) => boolean = () => false,
): Session | undefined {
  if (session.status !== "stopped") return undefined;
  return repo
    .list({ projectId: session.projectId ?? undefined, role: "agent", workKey: session.workKey })
    .filter(
      (s) =>
        s.forkedFrom?.kind === "handoff" &&
        s.forkedFrom.sessionId === session.id &&
        !s.archivedAt &&
        !down(s.provider),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}
