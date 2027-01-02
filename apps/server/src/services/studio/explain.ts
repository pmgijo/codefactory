import { randomUUID } from "node:crypto";
import {
  STUDIO_ASKS_KEPT,
  type StudioAsk,
  type StudioChange,
  type StudioDoc,
  type StudioView,
} from "@codefactory/contracts";
import { z } from "zod";
import { badRequest, conflict } from "../errors";
import { askJson } from "./ask";
import { someText } from "./lenient";
import { plainError } from "./repair";
import type { StudioService } from "./studio-service";
import { evidenceLines } from "./synth-prompts";

/**
 * The person asks about a waiting change or question that isn't clear, in their own words, and one
 * agent explains it plainly. It only informs: nothing is decided or changed, and the exchange stays
 * with the change.
 */

const SYSTEM = [
  "You explain one decision to the person who runs the organisation the product is for. They know their work and their people, not the code.",
  "Answer with one JSON object and nothing else.",
].join(" ");

const Explained = z.object({ answer: someText(2_000) });

/** All the agent may lean on: the change, its options, its evidence, the debate and past answers. */
export function explainPrompt(doc: StudioDoc, c: StudioChange, question: string): string {
  const cap = doc.domains.flatMap((d) => d.capabilities).find((x) => x.id === c.capabilityId);
  const mine = doc.evidence.filter(
    (e) => c.evidence.includes(e.id) || (cap && e.capabilityId === cap.id),
  );
  const said = doc.scans.flatMap((s) => s.debate).filter((t) => c.debate.includes(t.id));
  const before = c.asks.filter((a) => a.answer);
  return [
    "Answer the question below about a decision that waits for this person.",
    "- Answer what they asked first, in under 120 words of everyday language and short sentences.",
    "- Say what a person using the product would see or be able to do. No file names, code terms or jargon such as endpoint, scope, clause or defect; when the decision uses such a word, say what it means here.",
    "- When they ask what an option means or which to choose, give what each leads to for their people, and which is the safer one and why.",
    "- Use only the material below. When it doesn't answer the question, say so plainly instead of guessing.",
    "- Don't decide for them.",
    'Answer as {"answer": "..."}.',
    "",
    "## Their question",
    question,
    "",
    "## The decision",
    c.title,
    c.why,
    cap ? `It is about: ${cap.name}. ${cap.summary}` : "",
    cap?.gap ? `Missing today: ${cap.gap.line}` : "",
    c.after ?? "",
    ...c.positions.map((p) => `Option${p.recommended ? " (recommended)" : ""}: ${p.says}`),
    ...c.sides.map((s) => `Option: ${s.says}`),
    ...(before.length
      ? ["", "## Asked before", ...before.map((a) => `Q: ${a.question}\nA: ${a.answer}`)]
      : []),
    "",
    "## What the specialists said",
    ...said.map((t) => `- ${t.who}: ${t.line}`),
    "",
    "## Evidence",
    evidenceLines(doc, mine, 60),
  ].join("\n");
}

export class StudioExplainWork {
  constructor(private readonly studio: StudioService) {}

  ask(projectId: string, changeId: string, question: string): StudioView {
    const c = this.studio.doc(projectId).changes.find((x) => x.id === changeId);
    if (c?.status !== "pending")
      throw badRequest("No pending change matches", "studio_change_not_found");
    if (c.asks.some((a) => a.status === "running"))
      throw conflict("Your last question is still being answered", "studio_ask_running");
    const ask: StudioAsk = {
      id: randomUUID(),
      question,
      answer: null,
      status: "running",
      error: null,
      at: this.studio.now().toISOString(),
    };
    const prompt = explainPrompt(this.studio.doc(projectId), c, question);
    this.edit(projectId, changeId, (asks) => [...asks, ask].slice(-STUDIO_ASKS_KEPT));
    this.studio.runInBackground(projectId, `ask:${changeId}`, async () => {
      const res = await askJson(
        this.studio,
        projectId,
        "studio.explain",
        SYSTEM,
        prompt,
        Explained,
      ).catch((error) => ({ ok: false as const, error: plainError(error) }));
      this.edit(projectId, changeId, (asks) =>
        asks.map((a) =>
          a.id !== ask.id
            ? a
            : res.ok
              ? { ...a, status: "done", answer: res.data.answer }
              : { ...a, status: "failed", error: res.error.slice(0, 1_000) },
        ),
      );
    });
    return this.studio.view(projectId);
  }

  private edit(projectId: string, changeId: string, next: (asks: StudioAsk[]) => StudioAsk[]) {
    this.studio.update(projectId, (d) => ({
      ...d,
      changes: d.changes.map((c) => (c.id === changeId ? { ...c, asks: next(c.asks) } : c)),
    }));
  }
}

/** A question still being answered when the server stopped won't be: say so. */
export function settleAsks(doc: StudioDoc, running: (job: string) => boolean): StudioDoc {
  const stuck = (c: StudioChange) =>
    c.asks.some((a) => a.status === "running") && !running(`ask:${c.id}`);
  if (!doc.changes.some(stuck)) return doc;
  return {
    ...doc,
    changes: doc.changes.map((c) =>
      stuck(c)
        ? {
            ...c,
            asks: c.asks.map((a) =>
              a.status === "running"
                ? { ...a, status: "failed", error: "Stopped before it finished; ask again." }
                : a,
            ),
          }
        : c,
    ),
  };
}
