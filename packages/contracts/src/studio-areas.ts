import { z } from "zod";
import { Id, Timestamp } from "./common";
import { StudioCodeItem } from "./studio-evidence";

/**
 * Product Studio one area at a time (`docs/product-studio.md`), for a codebase too large to read
 * whole: an outline of both sides made from the files alone, the areas (or apps) it splits into,
 * and how far the work on each has got.
 */

const Text = (max: number) => z.string().trim().max(max);

/**
 * A folder of the code: a path relative to its side's root, `.` for the whole of it, or
 * `path/*` for only the files directly in it.
 */
export const StudioFolderPath = Text(1_000).min(1);

/** One folder in the outline: its size, and the pages, endpoints and data its files define. */
export const StudioFolder = z.object({
  path: StudioFolderPath,
  files: z.int().nonnegative(),
  lines: z.int().nonnegative(),
  screens: z.array(StudioCodeItem).default([]),
  endpoints: z.array(StudioCodeItem).default([]),
  entities: z.array(StudioCodeItem).default([]),
});
export type StudioFolder = z.infer<typeof StudioFolder>;

/** What both sides hold, listed from the files without an agent, and the search for areas in it. */
export const StudioOutline = z.object({
  status: z.enum(["running", "done", "failed"]),
  step: z.string().nullable().default(null),
  error: z.string().nullable().default(null),
  /** The apps and packages of this repository. */
  apps: z.array(StudioFolderPath).default([]),
  code: z.array(StudioFolder).default([]),
  legacy: z.array(StudioFolder).default([]),
  at: Timestamp,
});
export type StudioOutline = z.infer<typeof StudioOutline>;

/**
 * What one gap analysis covers. An `area` is a part of the business that would be modernised and
 * switched over as one piece: it holds several capabilities, and its code often runs across apps.
 * An `app` is one app of the repository, with whichever areas it holds.
 */
export const StudioArea = z.object({
  id: Id,
  kind: z.enum(["area", "app"]),
  name: Text(200).min(1),
  summary: Text(1_000).default(""),
  /** Its folders in this repository, and in the old app's code. */
  code: z.array(StudioFolderPath).max(1_000).default([]),
  legacy: z.array(StudioFolderPath).max(1_000).default([]),
  /** The old app's checklist items that belong to it, by id. */
  live: z.array(z.string()).max(500).default([]),
  /** The person changed it: finding the areas again leaves it alone. */
  edited: z.boolean().default(false),
});
export type StudioArea = z.infer<typeof StudioArea>;

/** The work on one area: both sides read, compared, then its gaps found by a run. */
export const StudioAreaWork = z.object({
  areaId: z.string().min(1),
  status: z.enum(["reading", "analysing", "done", "failed"]),
  step: z.string().nullable().default(null),
  error: z.string().nullable().default(null),
  /** Its gap analysis (`StudioScan`), once started. */
  runId: z.string().nullable().default(null),
  /** The capabilities on the map its code belongs to, once read. */
  capabilityIds: z.array(z.string()).max(5_000).default([]),
  /** Code files on both sides, and how many of them were unchanged since they were last read. */
  files: z.int().nonnegative().default(0),
  kept: z.int().nonnegative().default(0),
  /** Files listed for the area that were no longer on disk (or couldn't be opened), skipped. */
  skipped: z.array(z.string().max(1_000)).max(500).default([]),
  startedAt: Timestamp,
  finishedAt: Timestamp.nullable().default(null),
});
export type StudioAreaWork = z.infer<typeof StudioAreaWork>;

/** Change what an area is called or covers. */
export const UpdateStudioAreaRequest = z.object({
  name: Text(200).min(1).optional(),
  code: z.array(StudioFolderPath).max(1_000).optional(),
  legacy: z.array(StudioFolderPath).max(1_000).optional(),
});
export type UpdateStudioAreaRequest = z.infer<typeof UpdateStudioAreaRequest>;
