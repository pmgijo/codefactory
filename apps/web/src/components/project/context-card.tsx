import { contextFreshness } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { BookOpen, FileWarning } from "lucide-react";
import { SectionLabel } from "@/components/common/bits";
import { useContextDrafts, useContextLibrary } from "@/lib/context";

/**
 * What the project's context library holds, on its Overview (§12.7): how many documents agents
 * can work to, and what waits for a person (drafts to review, documents overdue for review). The
 * whole card opens the Context tab. Nothing is shown until the library has loaded.
 */
export function ContextCard({ projectId }: { projectId: string }) {
  const library = useContextLibrary(projectId).data;
  const drafts = useContextDrafts(projectId).data?.drafts.length ?? 0;
  if (!library) return null;
  const docs = library.docs.length;
  const now = new Date();
  const overdue = library.docs.filter((d) => contextFreshness(d.meta, now) === "overdue").length;
  const waiting = drafts + overdue;
  return (
    <section aria-label="Context" data-testid="project-context-card">
      <div className="mb-2 flex items-center gap-2">
        <SectionLabel>Context</SectionLabel>
        <Link
          to="/projects/$projectId/ground-truth"
          params={{ projectId }}
          className="ml-auto text-2xs text-muted-foreground hover:text-foreground"
          data-testid="context-card-ground-truth"
        >
          Ground truth
        </Link>
        <Link
          to="/projects/$projectId/context"
          params={{ projectId }}
          className="text-2xs text-muted-foreground hover:text-foreground"
        >
          Open →
        </Link>
      </div>
      <Link
        to="/projects/$projectId/context"
        params={{ projectId }}
        className="block divide-y divide-border rounded-xl border border-border bg-card transition-colors hover:border-primary/30"
      >
        <span className="flex items-center gap-3 px-3.5 py-3">
          <BookOpen className="size-4 text-muted-foreground" />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium">
              {docs === 0 ? "No documents yet" : `${docs} ${docs === 1 ? "document" : "documents"}`}
            </span>
            <span className="block text-2xs text-muted-foreground">
              {docs === 0
                ? "Add the policies and rules your agents should work to"
                : "What agents in this project work to"}
            </span>
          </span>
        </span>
        {waiting > 0 && (
          <span className="flex items-center gap-3 px-3.5 py-3" data-testid="context-card-waiting">
            <FileWarning className="size-4 text-status-waiting" />
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium">
                {[drafts > 0 && `${drafts} to review`, overdue > 0 && `${overdue} overdue`]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <span className="block text-2xs text-muted-foreground">
                {drafts > 0 && overdue > 0
                  ? "Drafts from an import, and documents past their review date"
                  : drafts > 0
                    ? "Drafts from an import wait for you"
                    : "Documents past their review date"}
              </span>
            </span>
          </span>
        )}
      </Link>
    </section>
  );
}
