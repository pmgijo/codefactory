import { z } from "zod";
import { Id } from "./common";
import { SecurityReport, SecuritySource } from "./security";

/**
 * Whether an agent works on a finding, or did (`GET /api/projects/:id/security`'s `work`), so the
 * Security tab shows it and doesn't start a second fix for it:
 * `fixing`: an Automated Workflow batch has it (waiting, building, in review, open PR);
 * `fix_session`: a session started from the tab, or by a security automation, has it;
 * `waiting_scan`: a batch fixed it, and the tool hasn't scanned the merged fix yet;
 * `failed`: a batch failed on it recently, and tries again later;
 * `left`: a builder left it on purpose (`reason`), until the tool reports it differently;
 * `rejected`: a person rejected the batch that had it;
 * `needs_person`: batches tried it twice and the tool still reports it.
 */
export const SecurityWorkState = z.enum([
  "fixing",
  "fix_session",
  "waiting_scan",
  "failed",
  "left",
  "rejected",
  "needs_person",
]);
export type SecurityWorkState = z.infer<typeof SecurityWorkState>;

/** States in which an agent is at the finding now: no other fix may take it. */
export const SECURITY_BUSY_STATES: readonly SecurityWorkState[] = ["fixing", "fix_session"];

/** One finding an agent works on or did, and where. */
export const SecurityFindingWork = z.object({
  source: SecuritySource,
  id: z.string().min(1),
  state: SecurityWorkState,
  /** The Automated Workflow item, when a batch has it. */
  itemId: Id.nullable(),
  /** The session working on it: the batch's builder, or the fix session. */
  sessionId: Id.nullable(),
  /** The work's title, for the link. */
  title: z.string().max(200).nullable(),
  /** Why a builder left it; null otherwise. */
  reason: z.string().max(500).nullable(),
});
export type SecurityFindingWork = z.infer<typeof SecurityFindingWork>;

/** The Security tab's report: the stored one, and which of its findings agents have. */
export const SecurityReportView = SecurityReport.extend({
  work: z.array(SecurityFindingWork).default([]),
});
export type SecurityReportView = z.infer<typeof SecurityReportView>;
