import { Link } from "@tanstack/react-router";
import { ChevronRight, Globe, UserRound } from "lucide-react";
import { IMPORT_STATE_LABEL, IMPORT_STATE_TONE } from "@/components/context-import/import-header";
import { useContextImports } from "@/lib/context";
import { ago } from "@/lib/format";
import { cn } from "@/lib/utils";

/** How many imports the strip names; older ones are a few clicks away from the newest. */
const SHOWN = 4;

/**
 * The project's site imports on the Context page (§12.7): each links to its live view, and says
 * where it is and how much of it waits on a person. Hidden while the project has none.
 */
export function ImportStrip({ projectId }: { projectId: string }) {
  const { data } = useContextImports(projectId);
  const imports = data?.imports ?? [];
  if (imports.length === 0) return null;
  return (
    <nav
      className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-5 py-1.5"
      aria-label="Site imports"
      data-testid="context-imports"
    >
      <span className="flex items-center gap-1 text-2xs text-muted-foreground">
        <Globe className="size-3" aria-hidden /> Imports
      </span>
      {imports.slice(0, SHOWN).map((imp) => (
        <Link
          key={imp.id}
          to="/projects/$projectId/context/imports/$importId"
          params={{ projectId, importId: imp.id }}
          className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-2xs hover:border-primary/50"
          title={`${imp.url} · started ${ago(imp.createdAt)}`}
          data-testid="context-import-link"
        >
          <span className="truncate font-medium">{imp.host}</span>
          <span className={cn("shrink-0 rounded-full px-1.5", IMPORT_STATE_TONE[imp.state])}>
            {IMPORT_STATE_LABEL[imp.state]}
          </span>
          {imp.needsYou > 0 && (
            <span className="inline-flex shrink-0 items-center gap-0.5 text-status-waiting tabular-nums">
              <UserRound className="size-3" aria-hidden /> {imp.needsYou}
            </span>
          )}
          <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden />
        </Link>
      ))}
      {imports.length > SHOWN && (
        <span className="text-2xs text-muted-foreground">and {imports.length - SHOWN} older</span>
      )}
    </nav>
  );
}
