import { createHash } from "node:crypto";
import {
  type ConfirmStudioBuiltRequest,
  STUDIO_CODE_SOURCE,
  type StudioCapability,
  type StudioDoc,
  type StudioView,
} from "@codefactory/contracts";
import { z } from "zod";
import { badRequest } from "../errors";
import { askJson } from "./ask";
import { gapWork } from "./facts";
import { someText, upTo } from "./lenient";
import type { StudioService } from "./studio-service";
import { visionForScan } from "./vision";

/**
 * "Built" is the one claim that hides work: a capability the code calls built gets no epics and
 * no review, so a wrong one is a missing feature no screen shows. So the code's word is checked
 * against what the vision asks of each capability (its target, in one line), by one batched call
 * started when the view is read, and the person can confirm what's built, say it isn't, or trust
 * the check. A capability that falls short of its target turns partly built, and the missing part
 * goes to Decisions as work, like any other gap.
 */

const BATCH = 25;
/** Prefix of the gap work a check or the person's "no" adds. */
const WORK = "built-check:";

const Answer = z.object({
  items: upTo(
    z.object({
      id: someText(200),
      target: someText(300),
      verdict: z.enum(["meets", "short"]).catch("meets"),
      why: z.string().max(1_000).catch(""),
    }),
    BATCH,
  ).default([]),
});

/** Fingerprint of what a capability was judged on: its code evidence and the vision. */
export function basisOf(cap: StudioCapability, vision: string): string {
  return createHash("sha1")
    .update(`${[...cap.evidence].sort().join(",")}\n${vision}`)
    .digest("hex")
    .slice(0, 16);
}

/** Built capabilities still to check: never checked, or their evidence or the vision changed. */
function unchecked(doc: StudioDoc, vision: string): StudioCapability[] {
  return doc.domains
    .flatMap((d) => d.capabilities)
    .filter(
      (c) =>
        c.state === "built" &&
        c.confirmed !== "yes" &&
        c.confirmed !== "no" &&
        c.builtCheck?.basis !== basisOf(c, vision),
    );
}

/** The map and changes with one capability changed, and its gap work added when it falls short. */
function withCap(doc: StudioDoc, id: string, change: (c: StudioCapability) => StudioCapability) {
  let added: StudioDoc["changes"] = [];
  const domains = doc.domains.map((d) => ({
    ...d,
    capabilities: d.capabilities.map((c) => {
      if (c.id !== id) return c;
      const next = change(c);
      const waiting = doc.changes.some(
        (w) =>
          w.status === "pending" &&
          w.capabilityId === id &&
          (w.op === "add-epic" || w.op === "add-story"),
      );
      const work =
        next.state === "partial" && !waiting && gapWork(WORK, `${WORK}${id}`, d.name, next);
      if (work) added = [work];
      return next;
    }),
  }));
  // A capability back to built drops the gap work a check added for it.
  const kept = doc.changes.filter(
    (w) =>
      !(w.id === `${WORK}${id}` && w.status === "pending" && changeOf(domains, id) === "built"),
  );
  return { ...doc, domains, changes: [...added, ...kept] };
}

const changeOf = (domains: StudioDoc["domains"], id: string) =>
  domains.flatMap((d) => d.capabilities).find((c) => c.id === id)?.state;

/** Short of its target: partly built, with the missing part as its gap. */
const short = (c: StudioCapability, why: string): StudioCapability => ({
  ...c,
  state: "partial",
  gap: { impact: "medium", line: why.slice(0, 1_000) || "Not fully built yet", goalId: null },
});

export class StudioBuiltCheckWork {
  /** What was asked this session, so a failed call isn't retried on every read. */
  private readonly tried = new Set<string>();

  constructor(private readonly studio: StudioService) {}

  /** Start checking built capabilities against the vision, once, when some are unchecked. */
  maybeStart(projectId: string, doc: StudioDoc): void {
    const vision = visionForScan(this.studio.deps.project(projectId));
    if (!vision) return;
    const todo = unchecked(doc, vision.text).slice(0, BATCH);
    if (todo.length === 0) return;
    const key = `${projectId}:${todo.map((c) => `${c.id}@${basisOf(c, vision.text)}`).join(",")}`;
    if (this.tried.has(key) || this.studio.anyRunning(projectId, "")) return;
    this.tried.add(key);
    const claims = new Map(
      doc.evidence
        .filter((e) => e.sourceId === STUDIO_CODE_SOURCE)
        .map((e) => [e.id, `${e.claim}${e.location ? ` (${e.location})` : ""}`]),
    );
    const prompt = [
      "Below is a product's vision, then capabilities its code already does, each with what the code shows.",
      "For each capability, write its target: what the vision asks of it, in one line under 200 characters.",
      'Then judge the code against that target: "meets" when the code does what the target asks, "short" when part of the target is not in the code.',
      "Judge against the target, not against unfinished code: code that works for today's process but not for what the vision asks is short.",
      'When short, "why" names the missing part in one plain sentence, without file names.',
      "When the vision says nothing about a capability, its target is what it does today, and it meets it.",
      "",
      'Answer as {"items": [{"id", "target", "verdict", "why"}]}, one per capability, with the id as given.',
      "",
      "# Vision",
      vision.text,
      "",
      "# Capabilities",
      ...todo.map((c) =>
        [
          `[${c.id}] ${c.name}${c.summary ? `: ${c.summary}` : ""}`,
          ...c.evidence
            .map((id) => claims.get(id))
            .filter(Boolean)
            .slice(0, 8)
            .map((l) => `  - ${l}`),
        ].join("\n"),
      ),
    ].join("\n");
    this.studio.runInBackground(projectId, "built-check", async () => {
      const asked = await askJson(
        this.studio,
        projectId,
        "studio.built-check",
        "You check a product's code against its vision. Answer with one JSON object and nothing else.",
        prompt,
        Answer,
      );
      if (!asked.ok) return;
      const at = this.studio.now().toISOString();
      const answers = new Map(asked.data.items.map((i) => [i.id, i]));
      this.studio.update(projectId, (d) => {
        let out = d;
        for (const c of todo) {
          const a = answers.get(c.id);
          if (!a) continue;
          const check = {
            verdict: a.verdict,
            why: a.why.trim(),
            basis: basisOf(c, vision.text),
            at,
          };
          out = withCap(out, c.id, (x) => {
            // The person's word, given while the call ran, stands.
            if (x.state !== "built" || x.confirmed === "yes" || x.confirmed === "no") return x;
            const checked = { ...x, target: a.target.trim().slice(0, 1_000), builtCheck: check };
            return a.verdict === "short" ? short(checked, check.why) : checked;
          });
        }
        return out;
      });
    });
  }

  /** The person's word on capabilities the code calls built. */
  confirm(projectId: string, req: ConfirmStudioBuiltRequest): StudioView {
    const doc = this.studio.doc(projectId);
    const known = new Set(doc.domains.flatMap((d) => d.capabilities.map((c) => c.id)));
    const missing = req.capabilityIds.find((id) => !known.has(id));
    if (missing) throw badRequest(`No capability ${missing}`, "studio_capability_not_found");
    this.studio.update(projectId, (d) => {
      let out = d;
      for (const id of req.capabilityIds)
        out = withCap(out, id, (c) => {
          if (req.answer === "no")
            return short(
              { ...c, confirmed: "no" },
              c.builtCheck?.verdict === "short"
                ? c.builtCheck.why
                : "You said this isn't fully built yet",
            );
          if (req.answer === "yes") return { ...c, confirmed: "yes", state: "built", gap: null };
          return { ...c, confirmed: "trusted" };
        });
      return out;
    });
    return this.studio.view(projectId);
  }
}
