import { z } from "zod";
import { Id, Timestamp } from "./common";

/**
 * Product Studio's change signals (`docs/product-studio.md`, "Signal-driven change"): anything
 * that moves the target, such as a policy clause that changed, an audit finding, an incident,
 * user feedback or a metric. A signal can be drafted into a change proposal, an epic of proposed
 * stories under the capability it touches, which waits on the person's yes like any other.
 */

/** One clause of a policy or procedure: a stable id (its number, or its place), a title, a hash. */
export const StudioClause = z.object({
  /** The clause's own number ("4.2.1") or heading, else its place ("p12"). */
  id: z.string().trim().min(1).max(80),
  title: z.string().trim().max(200).default(""),
  /** A short hash of its normalised text: a change shows as a new hash under the same id. */
  hash: z.string().trim().min(1).max(64),
});
export type StudioClause = z.infer<typeof StudioClause>;

export const StudioSignalKind = z.enum(["policy", "audit", "incident", "feedback", "metric"]);
export type StudioSignalKind = z.infer<typeof StudioSignalKind>;

/** A clause that changed between two reads of a source. */
export const StudioClauseChange = z.object({
  id: z.string().trim().min(1).max(80),
  change: z.enum(["changed", "added", "removed"]),
  title: z.string().trim().max(200).default(""),
  /** The clause's text before and after (cut short), when known. */
  was: z.string().max(2_000).default(""),
  now: z.string().max(2_000).default(""),
});
export type StudioClauseChange = z.infer<typeof StudioClauseChange>;

export const StudioSignalStatus = z.enum(["new", "drafting", "proposed", "dismissed", "failed"]);
export type StudioSignalStatus = z.infer<typeof StudioSignalStatus>;

export const StudioSignal = z.object({
  id: Id,
  kind: StudioSignalKind,
  title: z.string().trim().min(1).max(300),
  detail: z.string().trim().max(8_000).default(""),
  /** The source it came from (a policy re-read), or null when the person added it. */
  sourceId: z.string().nullable().default(null),
  clauses: z.array(StudioClauseChange).max(100).default([]),
  status: StudioSignalStatus.default("new"),
  error: z.string().nullable().default(null),
  /** Once drafted: the capability the proposal sits under, its epic, and why. */
  capabilityId: z.string().nullable().default(null),
  epicId: z.string().nullable().default(null),
  why: z.string().max(2_000).default(""),
  at: Timestamp,
});
export type StudioSignal = z.infer<typeof StudioSignal>;

/** How many signals a project keeps, newest first. */
export const STUDIO_SIGNALS_KEPT = 60;

/** `POST /studio/signals`: a signal the person adds (an audit finding, incident, feedback, metric). */
export const AddStudioSignalRequest = z.object({
  kind: StudioSignalKind.exclude(["policy"]),
  title: z.string().trim().min(1).max(300),
  detail: z.string().trim().max(8_000).default(""),
});
export type AddStudioSignalRequest = z.infer<typeof AddStudioSignalRequest>;
