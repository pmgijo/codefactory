import type {
  StudioCapability,
  StudioDoc,
  StudioDomain,
  StudioEpic,
  StudioStory,
  StudioStoryProgress,
} from "@codefactory/contracts";

/**
 * Where a story stands, for the backlog's filters and chips: the person's decision until it's
 * handed, then where the factory got to (read from GitHub by the server).
 */
export type StoryStage =
  | "proposed"
  | "accepted"
  | "rejected"
  | "in_factory"
  | "pr_open"
  | "merged"
  | "closed";

export const STAGE_LABEL: Record<StoryStage, string> = {
  proposed: "To decide",
  accepted: "Accepted",
  rejected: "Rejected",
  in_factory: "In factory",
  pr_open: "PR open",
  merged: "Merged",
  closed: "Closed",
};

/** Tailwind classes of a stage's dot. Violet marks what needs your yes. */
export const STAGE_DOT: Record<StoryStage, string> = {
  proposed: "bg-violet-400",
  accepted: "bg-primary",
  rejected: "bg-muted-foreground/40",
  in_factory: "bg-status-running",
  pr_open: "bg-status-running",
  merged: "bg-status-done",
  closed: "bg-muted-foreground/40",
};

export function storyStage(story: StudioStory, progress?: StudioStoryProgress): StoryStage {
  if (story.status !== "handed") return story.status;
  switch (progress?.stage) {
    case "merged":
      return "merged";
    case "pr_open":
      return "pr_open";
    case "closed":
      return "closed";
    default:
      return "in_factory";
  }
}

export interface StoryRow {
  domain: StudioDomain;
  capability: StudioCapability;
  epic: StudioEpic;
  story: StudioStory;
  stage: StoryStage;
}

export function storyRows(
  doc: StudioDoc,
  progress: Record<string, StudioStoryProgress>,
): StoryRow[] {
  return doc.domains.flatMap((domain) =>
    domain.capabilities.flatMap((capability) =>
      capability.epics.flatMap((epic) =>
        epic.stories.map((story) => ({
          domain,
          capability,
          epic,
          story,
          stage: storyStage(story, progress[story.id]),
        })),
      ),
    ),
  );
}

/** How a capability shows on the map. */
export type CapabilityLook = "built" | "partial" | "missing";

export interface CapabilitySummary {
  /** Built (green) when the scan found it built, or every story that counts has merged. */
  look: CapabilityLook;
  toDecide: number;
  inFactory: number;
  merged: number;
  /** Stories that count (not rejected or closed). */
  total: number;
}

export function capabilitySummary(
  capability: StudioCapability,
  progress: Record<string, StudioStoryProgress>,
): CapabilitySummary {
  let toDecide = 0;
  let inFactory = 0;
  let merged = 0;
  let total = 0;
  for (const e of capability.epics)
    for (const s of e.stories) {
      const stage = storyStage(s, progress[s.id]);
      if (stage === "rejected" || stage === "closed") continue;
      total++;
      if (stage === "proposed") toDecide++;
      else if (stage === "in_factory" || stage === "pr_open") inFactory++;
      else if (stage === "merged") merged++;
    }
  const look: CapabilityLook =
    capability.state === "built" || (total > 0 && merged === total)
      ? "built"
      : merged > 0
        ? "partial"
        : capability.state;
  return { look, toDecide, inFactory, merged, total };
}

/** Whether any of the texts holds the query, ignoring case; an empty query matches all. */
export function textMatches(query: string, ...texts: (string | null | undefined)[]): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return texts.some((t) => t?.toLowerCase().includes(q));
}

/** Whether a story, with where it sits, matches a backlog search (such as "LMI"). */
export function storyMatches(row: StoryRow, query: string): boolean {
  return textMatches(
    query,
    row.story.title,
    row.story.summary,
    ...row.story.acceptanceCriteria,
    row.epic.title,
    row.epic.summary,
    row.capability.name,
    row.capability.summary,
    row.domain.name,
  );
}

/** Whether a capability, or any of its epics and stories, matches a backlog search. */
export function capabilityMatches(c: StudioCapability, query: string): boolean {
  return textMatches(
    query,
    c.name,
    c.summary,
    ...c.epics.flatMap((e) => [
      e.title,
      e.summary,
      ...e.stories.flatMap((s) => [s.title, s.summary, ...s.acceptanceCriteria]),
    ]),
  );
}
