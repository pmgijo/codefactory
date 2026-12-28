import type {
  EditStudioChangeRequest,
  StudioChange,
  StudioDebateTurn,
  StudioDoc,
  StudioGap,
  StudioView,
} from "@codefactory/contracts";
import { z } from "zod";
import { badRequest, conflict } from "../errors";
import { capText, storyText } from "./changes";
import { debate } from "./debate";
import { someText, text, upTo } from "./lenient";
import { StudioReviewWork } from "./review";
import type { StudioService } from "./studio-service";
import { evidenceLines, SYNTH_SYSTEM } from "./synth-prompts";

/**
 * The person's two other answers to a waiting change, besides accept and reject: edit what it
 * becomes (then accept it as edited), or ask for changes with a note, which sends that one change
 * back through the lead and the specialists and puts the rework back in Review for them.
 */

type Edit = Omit<EditStudioChangeRequest, "accept" | "gap"> & { gap?: string | null };

/** The gap with the person's words for what's missing; null when they leave it unchanged. */
function gapOf(gap: StudioGap | null, line: string | null | undefined): StudioGap | null {
  if (line === null || line === undefined) return gap;
  if (!line) return null;
  return { impact: gap?.impact ?? "medium", line, goalId: gap?.goalId ?? null };
}

/** The change with what it becomes replaced by the edit, or null when it can't be edited. */
export function editedChange(doc: StudioDoc, c: StudioChange, e: Edit): StudioChange | null {
  const original = c.original ?? { title: c.title, after: c.after };
  const ac = (old: string[]) => (e.acceptanceCriteria.length ? e.acceptanceCriteria : old);
  switch (c.op) {
    case "add-capability": {
      if (!c.capability) return null;
      const capability = {
        ...c.capability,
        name: e.title,
        summary: e.summary,
        state: e.state ?? c.capability.state,
        gap: gapOf(c.capability.gap, e.gap),
      };
      return {
        ...c,
        original,
        capability,
        title: `Add capability ${e.title}`,
        after: capText(capability),
      };
    }
    case "edit-capability": {
      if (!c.fields) return null;
      const was = doc.domains.flatMap((d) => d.capabilities).find((x) => x.id === c.capabilityId);
      const fields = {
        ...c.fields,
        ...(e.summary ? { summary: e.summary } : {}),
        ...(e.state ? { state: e.state } : {}),
        ...(e.gap !== null ? { gap: gapOf(c.fields.gap ?? was?.gap ?? null, e.gap) } : {}),
      };
      return {
        ...c,
        original,
        fields,
        after: was ? capText({ ...was, ...fields }) : (e.summary ?? c.after),
      };
    }
    case "add-epic": {
      if (!c.epic) return null;
      const epic = { ...c.epic, title: e.title, summary: e.summary };
      return {
        ...c,
        original,
        epic,
        title: `Add epic ${e.title}`,
        after: [epic.title, epic.summary, ...epic.stories.map((s) => `- ${s.title}`)]
          .filter(Boolean)
          .join("\n"),
      };
    }
    case "add-story":
    case "edit-story": {
      if (!c.story) return null;
      const story = {
        ...c.story,
        title: e.title,
        summary: e.summary,
        acceptanceCriteria: ac(c.story.acceptanceCriteria),
      };
      return {
        ...c,
        original,
        story,
        title: `${c.op === "add-story" ? "Add story" : "Reword story"} ${e.title}`,
        after: storyText(story),
      };
    }
    default:
      return null;
  }
}

const Reworked = z.object({
  title: someText(400),
  summary: text(4_000).default(""),
  state: z.enum(["built", "partial", "missing"]).nullable().default(null).catch(null),
  acceptanceCriteria: upTo(someText(1_000), 12).default([]),
});
type Reworked = z.infer<typeof Reworked>;

const describe = (a: Reworked) =>
  [
    a.title,
    a.state ? `Status: ${a.state}` : "",
    a.summary,
    ...a.acceptanceCriteria.map((c) => `- ${c}`),
  ]
    .filter(Boolean)
    .join("\n");

export class StudioReworkWork {
  private readonly review: StudioReviewWork;
  constructor(private readonly studio: StudioService) {
    this.review = new StudioReviewWork(studio);
  }

  private pending(projectId: string, changeId: string): StudioChange {
    const c = this.studio.doc(projectId).changes.find((x) => x.id === changeId);
    if (c?.status !== "pending")
      throw badRequest("No pending change matches", "studio_change_not_found");
    return c;
  }

  private replace(projectId: string, changeId: string, next: (c: StudioChange) => StudioChange) {
    this.studio.update(projectId, (d) => ({
      ...d,
      changes: d.changes.map((c) => (c.id === changeId ? next(c) : c)),
    }));
  }

  /** Save the person's edit; with `accept`, apply it to the map as edited. */
  edit(projectId: string, changeId: string, req: EditStudioChangeRequest): StudioView {
    const c = this.pending(projectId, changeId);
    const edited = editedChange(this.studio.doc(projectId), c, req);
    if (!edited) throw badRequest("This change can't be edited", "studio_change_not_editable");
    this.replace(projectId, changeId, () => ({ ...edited, edited: true }));
    if (req.accept) {
      return this.review.decide(projectId, { ids: [changeId], decision: "accept", pick: null });
    }
    return this.studio.view(projectId);
  }

  /** Send one change back to the panel with the person's note. */
  rework(projectId: string, changeId: string, note: string): StudioView {
    const c = this.pending(projectId, changeId);
    if (c.op === "dispute" || c.op === "conflict" || c.op === "merge-capabilities") {
      throw badRequest("Pick an option for this one instead", "studio_change_not_editable");
    }
    if (c.rework?.status === "running") {
      throw conflict("The panel is already reworking this change", "studio_rework_running");
    }
    const at = this.studio.now().toISOString();
    this.replace(projectId, changeId, (x) => ({
      ...x,
      rework: { note, status: "running", error: null, at },
    }));
    this.studio.runInBackground(projectId, `rework:${changeId}`, () =>
      this.run(projectId, changeId, note, at),
    );
    return this.studio.view(projectId);
  }

  /** Stop waiting for a rework; whatever it returns later is dropped. */
  cancel(projectId: string, changeId: string): StudioView {
    this.pending(projectId, changeId);
    this.replace(projectId, changeId, (x) => ({ ...x, rework: null }));
    return this.studio.view(projectId);
  }

  private async run(projectId: string, changeId: string, note: string, at: string) {
    const doc = this.studio.doc(projectId);
    const c = doc.changes.find((x) => x.id === changeId);
    if (!c) return;
    const still = () => {
      const now = this.studio.doc(projectId).changes.find((x) => x.id === changeId);
      return now?.status === "pending" && now.rework?.status === "running" && now.rework.at === at;
    };
    const cap = doc.domains.flatMap((d) => d.capabilities).find((x) => x.id === c.capabilityId);
    const mine = doc.evidence.filter(
      (e) => c.evidence.includes(e.id) || (cap && e.capabilityId === cap.id),
    );
    const users = doc.scans.find((s) => s.users?.length)?.users ?? [];
    const material = [
      "## The change as proposed",
      c.title,
      c.before ? `Now:\n${c.before}` : "",
      c.after ? `Becomes:\n${c.after}` : "",
      c.why ? `Why: ${c.why}` : "",
      "",
      "## The product owner's note",
      note,
      "",
      "## Evidence",
      evidenceLines(doc, mine, 120),
    ]
      .filter((l) => l !== null)
      .join("\n");
    const brief = [
      "Rework one change proposed for a product's map, following the product owner's note. Keep what the note doesn't ask to change; follow the note unless the evidence plainly contradicts it, and then say so.",
      c.op === "add-story" || c.op === "edit-story"
        ? "It is a story: give its title, a one-paragraph summary and 2 to 5 acceptance criteria a test can check."
        : c.op === "add-epic"
          ? "It is an epic: give its title and a one-paragraph summary."
          : 'It is a capability: give its name as "title", what it does as "summary", and its "state" (built, partial or missing).',
      'Answer as {"title", "summary", "state", "acceptanceCriteria": ["..."]}.',
      "",
      material,
    ].join("\n");
    const turns: string[] = [];
    const result = await debate(
      this.studio,
      {
        turn: (t: StudioDebateTurn) => {
          if (!turns.includes(t.id)) turns.push(t.id);
          this.studio.update(projectId, (d) => ({
            ...d,
            scans: d.scans.map((s) =>
              s.id === c.runId
                ? {
                    ...s,
                    debate: s.debate.some((x) => x.id === t.id)
                      ? s.debate.map((x) => (x.id === t.id ? t : x))
                      : [...s.debate, t],
                  }
                : s,
            ),
          }));
        },
        usage: () => {},
      },
      {
        projectId,
        runId: c.runId,
        about: `Your note on ${cap?.name ?? c.title}`,
        capabilityId: c.capabilityId,
        job: "studio.rework",
        system: SYNTH_SYSTEM,
        brief,
        material,
        schema: Reworked,
        describe,
        users,
      },
    );
    if (!still()) return;
    if ("error" in result) {
      this.replace(projectId, changeId, (x) => ({
        ...x,
        rework: x.rework && { ...x.rework, status: "failed", error: result.error },
      }));
      return;
    }
    const a = result.answer;
    const latest = this.studio.doc(projectId);
    const now = latest.changes.find((x) => x.id === changeId);
    if (!now) return;
    const next = editedChange(latest, now, {
      title: a.title,
      summary: a.summary,
      state: a.state,
      acceptanceCriteria: a.acceptanceCriteria,
    });
    this.replace(projectId, changeId, (x) => ({
      ...(next ?? x),
      why: result.decision.agreed || x.why,
      debate: [...turns, ...x.debate].slice(0, 12),
      rework: x.rework && { ...x.rework, status: "done" },
    }));
  }
}

/** A rework that was running when the server stopped can't finish: say so. */
export function settleReworks(doc: StudioDoc, running: (job: string) => boolean): StudioDoc {
  const stuck = doc.changes.filter(
    (c) => c.rework?.status === "running" && !running(`rework:${c.id}`),
  );
  if (stuck.length === 0) return doc;
  return {
    ...doc,
    changes: doc.changes.map((c) =>
      stuck.includes(c) && c.rework
        ? {
            ...c,
            rework: {
              ...c.rework,
              status: "failed",
              error: "Stopped before it finished; ask again.",
            },
          }
        : c,
    ),
  };
}
