import { type ItemOf, PROVIDER_FAILOVER_CODE, type Session } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, ArrowRightLeft } from "lucide-react";
import { useSnapshotData } from "@/lib/queries";

/**
 * Provider failover's hand-off, where the person looks (§8.1): the notice in the session that
 * stopped links to the session that continues its work, and while the stopped session is open a
 * line above its composer says where the work went. A message sent from there goes to that
 * session (the server passes it on).
 */

/** The session a `provider_failover` notice says took the work over, or null. */
export function failoverHandoffOf(item: ItemOf<"notice">): string | null {
  if (item.code !== PROVIDER_FAILOVER_CODE) return null;
  const data = item.data as { action?: unknown; sessionId?: unknown } | undefined;
  return data?.action === "handed_off" && typeof data.sessionId === "string"
    ? data.sessionId
    : null;
}

/** The hand-off notice, whole, with a link to the session that continues the work. */
export function FailoverHandoffCard({
  item,
  sessionId,
}: {
  item: ItemOf<"notice">;
  sessionId: string;
}) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-status-waiting/25 bg-status-waiting/[0.06] px-3 py-2 text-2xs text-status-waiting">
      <AlertTriangle className="mt-px size-3.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-foreground">{item.message}</p>
        <Link
          to="/sessions/$sessionId"
          params={{ sessionId }}
          className="mt-1 inline-flex items-center gap-1 font-medium underline-offset-2 hover:underline"
        >
          <ArrowRightLeft className="size-3" />
          Open the session that continues this work
        </Link>
      </div>
    </div>
  );
}

/** The newest session a handoff from `session` started, not archived. */
export function continuationOf(
  sessions: readonly Session[],
  session: Pick<Session, "id">,
): Session | undefined {
  return sessions
    .filter(
      (s) =>
        s.forkedFrom?.kind === "handoff" && s.forkedFrom.sessionId === session.id && !s.archivedAt,
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

/** Above the composer of a session failover stopped: where its work goes on. */
export function ContinuedInBanner({ session }: { session: Session }) {
  const next = useSnapshotData((s) => continuationOf(s.sessions, session), undefined);
  const providers = useSnapshotData((s) => s.runner.providers, []);
  if (session.status !== "stopped" || !next) return null;
  const name = (id: string) => providers.find((p) => p.id === id)?.displayName ?? id;
  return (
    <div className="mx-auto mb-2 flex w-full max-w-[var(--chat-width,48rem)] items-center gap-2 rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-2xs text-muted-foreground">
      <ArrowRightLeft className="size-3.5 shrink-0" />
      <span className="min-w-0">
        This work continues in{" "}
        <Link
          to="/sessions/$sessionId"
          params={{ sessionId: next.id }}
          className="font-medium text-foreground underline-offset-2 hover:underline"
        >
          {next.title ?? next.purpose}
        </Link>{" "}
        on {name(next.provider)}. A message you send here goes there while {name(session.provider)}{" "}
        is out.
      </span>
    </div>
  );
}
