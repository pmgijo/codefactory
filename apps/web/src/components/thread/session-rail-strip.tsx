import type { Session } from "@codefactory/contracts";
import { SessionGateRail } from "@/components/gate-rail/session-rail";
import { carriesWork } from "@/lib/session-rail";

/**
 * The session's gate rail under its header (§16.4): Implement, Gates, Review and Merge, and where
 * the work is between them. It is the factory item's rail for a session's own work, so one picture
 * reads the same in every mode. A session that carries no work (the Assistant, Chief, a Read-only
 * session) has none, and the strip hides on a narrow thread, where the GitHub panel has it.
 */
export function SessionRailStrip({ session }: { session: Session }) {
  if (!carriesWork(session)) return null;
  return (
    // The outer element is the container the inner one queries: an element can't query itself.
    <div className="@container shrink-0">
      <div
        className="hidden border-b border-border/70 px-4 py-1 @[36rem]:block"
        data-testid="session-rail-strip"
      >
        <SessionGateRail session={session} className="py-0" />
      </div>
    </div>
  );
}
