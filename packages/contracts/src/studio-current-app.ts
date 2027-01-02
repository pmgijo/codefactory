import { z } from "zod";
import { Id, Timestamp } from "./common";
import { StudioProgress } from "./studio-legacy";

/**
 * The current app a project modernises, when it is known by its live website
 * (`docs/product-studio.md`, "Modernising the current app"): the pages read from it, and the
 * checklist of what it does compared with this repository, so the person can see whether they
 * can switch over. A current app known by its code is mapped in `studio-legacy.ts` instead.
 */

const Text = (max: number) => z.string().trim().max(max);

/** What the project is: decides which steps the studio leads with. */
export const StudioStart = z.enum(["new", "improve", "modernise"]);
export type StudioStart = z.infer<typeof StudioStart>;

/** One page of the current app's website, as it was read. */
export const StudioSitePage = z.object({
  url: Text(2_000).min(1),
  title: Text(300).default(""),
  headings: z.array(Text(200)).max(30).default([]),
  /** Each form's fields and button, in a line: "Name, Email, Message (Send)". */
  forms: z.array(Text(400)).max(10).default([]),
  /** Pages of the same kind that were seen but not opened, such as the other news articles. */
  similar: z.int().nonnegative().default(0),
});
export type StudioSitePage = z.infer<typeof StudioSitePage>;

/**
 * Where one thing the current app does stands in this repository. `unsure`: the check could
 * neither find it nor rule it out, so it is for a person to look at and never becomes work.
 */
export const StudioChecklistState = z.enum(["working", "partial", "missing", "unsure"]);
export type StudioChecklistState = z.infer<typeof StudioChecklistState>;

export const StudioChecklistItem = z.object({
  id: Id,
  /** What a person can do or find there, such as "Search the church directory". */
  name: Text(300).min(1),
  detail: Text(1_000).default(""),
  url: Text(2_000).default(""),
  /** Null until it is compared. */
  state: StudioChecklistState.nullable().default(null),
  /** One line on why, and where in this repository. */
  note: Text(1_000).default(""),
  at: z.array(Text(300)).max(8).default([]),
  /** The person left it out of the new app on purpose. */
  dropped: z.boolean().default(false),
});
export type StudioChecklistItem = z.infer<typeof StudioChecklistItem>;

export const StudioCurrentApp = z.object({
  /** The source (kind `site`) it was read from. */
  sourceId: z.string().min(1),
  url: Text(2_000).min(1),
  status: z.enum(["reading", "comparing", "read", "done", "failed"]),
  /** What it is doing now, while it works. */
  step: Text(300).nullable().default(null),
  /** How far that is: pages opened, batches listed or things checked. */
  progress: StudioProgress.nullable().default(null),
  error: Text(1_000).nullable().default(null),
  pages: z.array(StudioSitePage).max(200).default([]),
  /** Pages found on the site in all, opened or not. */
  found: z.int().nonnegative().default(0),
  items: z.array(StudioChecklistItem).max(200).default([]),
  readAt: Timestamp.nullable().default(null),
  comparedAt: Timestamp.nullable().default(null),
});
export type StudioCurrentApp = z.infer<typeof StudioCurrentApp>;

/** Say what the project is. */
export const SetStudioStartRequest = z.object({ start: StudioStart });
export type SetStudioStartRequest = z.infer<typeof SetStudioStartRequest>;

/** Leave a checklist item out of the new app, or bring it back. */
export const DropChecklistItemRequest = z.object({ dropped: z.boolean() });
export type DropChecklistItemRequest = z.infer<typeof DropChecklistItemRequest>;
