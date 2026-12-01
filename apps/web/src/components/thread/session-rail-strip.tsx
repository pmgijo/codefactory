import type { Session } from "@codefactory/contracts";
import { SessionRailBar } from "@/components/gate-rail/compact-bar";
import { carriesWork } from "@/lib/session-rail";

/**
 * The session's rail under its header (§16.4, gated flows §16.5): one line with where the work
 * stands in words, a thin bar with a segment per step (Implement, Gates, Review, Merge) and the one
 * thing to do about it. The full stepper is in the GitHub panel. A session that carries no work
 * (the Assistant, Chief, a Read-only session) has none, and the strip hides on a narrow thread,
 * where the GitHub panel has it.
 */
export function SessionRailStrip({ session }: { session: Session }) {
  if (!carriesWork(session)) return null;
  return (
    // The outer element is the container the inner one queries: an element can't query itself.
    <div className="@container shrink-0">
      <div
        className="hidden border-b border-border/70 px-4 @[36rem]:block"
        data-testid="session-rail-strip"
      >
        <SessionRailBar session={session} />
      </div>
    </div>
  );
}
