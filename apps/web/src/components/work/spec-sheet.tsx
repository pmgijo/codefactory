import type { Session } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { SpecCard } from "@/components/thread/spec-card";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useSnapshotData } from "@/lib/queries";

/**
 * A session's spec in a side panel, from the Work tab: read, edit and approve it (or ask for
 * changes) without leaving the list. The session is read live, so the card follows the decision.
 * The panel takes half the screen or more, and the card uses its width rather than the
 * composer's column.
 */
export function SpecSheet({
  sessionId,
  onClose,
}: {
  sessionId: string | null;
  onClose: () => void;
}) {
  const session = useSnapshotData<Session | undefined>(
    (s) => s.sessions.find((x) => x.id === sessionId),
    undefined,
  );
  return (
    <Sheet open={sessionId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-none data-[side=right]:md:w-1/2 data-[side=right]:md:min-w-[36rem]"
      >
        <SheetHeader>
          <SheetTitle>{session?.title ?? session?.purpose ?? "Spec"}</SheetTitle>
          <SheetDescription>
            Review what the agent will build and how "done" is checked, edit it if you like, then
            approve.
          </SheetDescription>
        </SheetHeader>
        {session && (
          <div className="space-y-3 pb-6 [&_[data-testid=spec-card]]:max-w-none [&_[data-testid=spec-card]]:px-4">
            <SpecCard session={session} />
            <div className="px-4">
              <Button size="sm" variant="ghost" asChild>
                <Link to="/sessions/$sessionId" params={{ sessionId: session.id }}>
                  Open the session
                </Link>
              </Button>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
