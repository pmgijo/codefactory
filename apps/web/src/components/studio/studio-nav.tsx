import { Link } from "@tanstack/react-router";
import {
  Compass,
  FolderSearch,
  Layers,
  LayoutList,
  ListChecks,
  Settings2,
  Sparkles,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The pages of Product Studio, in the order of its sidebar. */
export type StudioPageKey =
  | "current"
  | "vision"
  | "sources"
  | "evidence"
  | "synthesize"
  /** The changes a synthesis proposed, waiting for an accept or reject. */
  | "review"
  /** The old name of Synthesize, kept so links still open it. */
  | "scans"
  | "backlog"
  | "settings";
/** The backlog's views: the heatmap (the default), the node graph, the domain map, the list. */
export type BacklogMode = "nodes" | "heatmap" | "map" | "list";

export const STUDIO_PAGE_TITLE: Record<StudioPageKey, string> = {
  current: "Current state",
  vision: "Product vision",
  sources: "Sources",
  evidence: "Evidence",
  synthesize: "Synthesize",
  scans: "Synthesize",
  review: "Review",
  backlog: "Backlog",
  settings: "Studio settings",
};

const ROW =
  "flex h-7 w-full min-w-0 items-center gap-2 rounded-[5px] px-2 text-sm text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10";
const ACTIVE = "bg-accent font-medium text-foreground";

function Row({
  projectId,
  page,
  active,
  icon,
  count,
}: {
  projectId: string;
  page: StudioPageKey;
  active: boolean;
  icon: ReactNode;
  count?: number | string | null;
}) {
  return (
    <Link
      to="/projects/$projectId/studio"
      params={{ projectId }}
      search={{ page }}
      aria-current={active ? "page" : undefined}
      className={cn(ROW, active && ACTIVE)}
    >
      <span className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-3.5">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{STUDIO_PAGE_TITLE[page]}</span>
      {count !== undefined && count !== null && count !== 0 && (
        <span className="text-2xs text-muted-foreground tabular-nums">{count}</span>
      )}
    </Link>
  );
}

/**
 * Product Studio's sidebar: Current state, Vision, Sources (with their evidence), Synthesize, Review,
 * Backlog, then Settings. The product loop reads top to bottom: map what is built, write the vision, add sources, synthesize and
 * review the changes, then work the backlog.
 */
export function StudioNav({
  projectId,
  page,
  counts,
}: {
  projectId: string;
  page: StudioPageKey;
  counts: {
    current?: string | null;
    goals: number;
    sources: number;
    toDecide: number;
    toReview: number;
  };
}) {
  return (
    <nav
      aria-label="Product Studio"
      className="flex w-48 shrink-0 flex-col gap-px border-r border-border bg-sidebar px-2 py-3"
      data-testid="studio-nav"
    >
      <div className="flex items-center gap-1.5 px-2 pb-2 text-2xs font-medium text-muted-foreground">
        <span className="size-1.5 rounded-[2px] bg-primary" aria-hidden="true" />
        Product Studio
      </div>
      <Row
        projectId={projectId}
        page="current"
        active={page === "current"}
        icon={<Layers />}
        count={counts.current}
      />
      <Row
        projectId={projectId}
        page="vision"
        active={page === "vision"}
        icon={<Compass />}
        count={counts.goals ? `${counts.goals} goals` : null}
      />
      <Row
        projectId={projectId}
        page="sources"
        active={page === "sources" || page === "evidence"}
        icon={<FolderSearch />}
        count={counts.sources}
      />
      <Row
        projectId={projectId}
        page="synthesize"
        active={page === "synthesize" || page === "scans"}
        icon={<Sparkles />}
      />
      <Row
        projectId={projectId}
        page="review"
        active={page === "review"}
        icon={<ListChecks />}
        count={counts.toReview}
      />
      <Row
        projectId={projectId}
        page="backlog"
        active={page === "backlog"}
        icon={<LayoutList />}
        count={counts.toDecide ? `${counts.toDecide} to decide` : null}
      />
      <div className="my-2 border-t border-border" />
      <Row
        projectId={projectId}
        page="settings"
        active={page === "settings"}
        icon={<Settings2 />}
      />
    </nav>
  );
}
