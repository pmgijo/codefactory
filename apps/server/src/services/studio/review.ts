import {
  type DecideStudioChangesRequest,
  needsDraft,
  STUDIO_CLEARED,
  STUDIO_CODE_SOURCE,
  type StudioChange,
  type StudioGoal,
  type StudioView,
  undrafted,
} from "@codefactory/contracts";
import { badRequest } from "../errors";
import { applyChange, tagEvidence } from "./changes";
import { draftStory } from "./gap-stories";
import type { StudioService } from "./studio-service";
import { visionFile } from "./vision";

/**
 * The person's review of a synthesis's changes: accept applies each to the map in order, reject
 * drops it. A change whose target is no longer on the map is closed with a note. For a conflict,
 * accepting with a pick records the side they went with, which the next synthesis follows.
 */
export class StudioReviewWork {
  constructor(private readonly studio: StudioService) {}

  decide(projectId: string, req: DecideStudioChangesRequest): StudioView {
    if (req.decision === "reopen") return this.reopen(projectId, req.ids);
    const doc = this.studio.doc(projectId);
    const wanted = new Set(req.ids);
    // Cleared is set aside, not turned down: the next gap analysis may propose it again.
    const no = req.decision === "clear" ? STUDIO_CLEARED : null;
    const pending = doc.changes.filter((c) => wanted.has(c.id) && c.status === "pending");
    if (pending.length === 0)
      throw badRequest("No pending change matches", "studio_change_not_found");
    const goals = this.goals(projectId);
    this.studio.update(projectId, (d) => {
      let domains = d.domains;
      const decided = new Map<string, StudioChange>();
      for (const change of d.changes) {
        if (!wanted.has(change.id) || change.status !== "pending") continue;
        if (req.decision === "reject" || req.decision === "clear") {
          decided.set(change.id, {
            ...change,
            status: "rejected",
            ...(no ? { resolution: no } : {}),
          });
          // Leaving a capability off the map leaves off the work on it that waits with it.
          if (change.op === "add-capability") {
            const onMap = domains.some((x) =>
              x.capabilities.some((c) => c.id === change.capabilityId),
            );
            for (const w of d.changes)
              if (
                !onMap &&
                w.status === "pending" &&
                w.id !== change.id &&
                w.capabilityId === change.capabilityId &&
                (w.op === "add-epic" || w.op === "add-story")
              )
                decided.set(w.id, {
                  ...w,
                  status: "rejected",
                  resolution: no ?? "You left its capability off the map.",
                });
          }
          continue;
        }
        if (change.op === "dispute") {
          // By the option's words: one specialist can offer more than one.
          const side = change.positions.find((p) => p.says === req.pick);
          if (req.pick && !side) {
            throw badRequest("That option is no longer one of the answers", "studio_no_option");
          }
          decided.set(change.id, {
            ...change,
            status: "accepted",
            resolution: side ? `Go with the ${WHO[side.who]}: ${side.says}` : "Noted",
          });
          continue;
        }
        if (change.op === "conflict") {
          const side = change.sides.find((s) => s.evidenceId === req.pick);
          decided.set(change.id, {
            ...change,
            status: "accepted",
            resolution: side ? `Go with ${sourceOf(d, side.evidenceId)}: ${side.says}` : "Noted",
          });
          continue;
        }
        const next = applyChange(domains, change);
        if (next) {
          const yes: StudioChange = { ...change, status: "accepted" };
          // A gap accepted with no story to build it gets one drafted, to review in the backlog.
          domains = needsDraft(next, yes) ? draftStory(next, yes, goals) : next;
          decided.set(change.id, yes);
        } else {
          decided.set(change.id, {
            ...change,
            status: "rejected",
            resolution: "What it changes is no longer on the map.",
          });
        }
      }
      return {
        ...d,
        domains,
        evidence: tagEvidence(d.evidence, domains),
        changes: d.changes.map((c) => decided.get(c.id) ?? c),
      };
    });
    return this.studio.view(projectId);
  }

  /**
   * Draft a story for each gap accepted earlier that has none: the person's ask, never on its
   * own, so what they decided before stays as it is.
   */
  draftAccepted(projectId: string): StudioView {
    const doc = this.studio.doc(projectId);
    if (undrafted(doc.domains, doc.changes).length === 0)
      throw badRequest("Every accepted gap has a story", "studio_nothing_to_draft");
    const goals = this.goals(projectId);
    this.studio.update(projectId, (d) => ({
      ...d,
      domains: undrafted(d.domains, d.changes).reduce(
        (domains, change) =>
          needsDraft(domains, change) ? draftStory(domains, change, goals) : domains,
        d.domains,
      ),
    }));
    return this.studio.view(projectId);
  }

  private goals(projectId: string): StudioGoal[] {
    try {
      return visionFile(this.studio.deps.project(projectId)).goals;
    } catch {
      return [];
    }
  }

  /** Bring cleared gaps back to wait for a yes or no: the undo of "Clear these". */
  private reopen(projectId: string, ids: string[]): StudioView {
    const wanted = new Set(ids);
    const cleared = (c: StudioChange) =>
      wanted.has(c.id) && c.status === "rejected" && c.resolution === STUDIO_CLEARED;
    if (!this.studio.doc(projectId).changes.some(cleared))
      throw badRequest("No cleared change matches", "studio_change_not_found");
    this.studio.update(projectId, (d) => ({
      ...d,
      changes: d.changes.map((c) =>
        cleared(c) ? { ...c, status: "pending", resolution: null } : c,
      ),
    }));
    return this.studio.view(projectId);
  }
}

const WHO = {
  lead: "lead analyst",
  experience: "customer experience specialist",
  policy: "policy and risk specialist",
  codebase: "codebase analyst",
  users: "users (SOP personas)",
} as const;

function sourceOf(
  doc: {
    evidence: { id: string; sourceId: string; location: string }[];
    sources: { id: string; title: string }[];
  },
  evidenceId: string,
) {
  const e = doc.evidence.find((x) => x.id === evidenceId);
  if (!e) return "this side";
  const title =
    e.sourceId === STUDIO_CODE_SOURCE
      ? "the code"
      : (doc.sources.find((s) => s.id === e.sourceId)?.title ?? "the source");
  return e.location ? `${title} (${e.location})` : title;
}
