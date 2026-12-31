import { createHash } from "node:crypto";
import type {
  ConfirmStudioBuiltRequest,
  MarkStudioNewRequest,
  StudioBuiltCheck,
  StudioCapability,
  StudioDoc,
  StudioUsage,
  StudioView,
} from "@codefactory/contracts";
import { z } from "zod";
import { badRequest } from "../errors";
import { askJson, eachLimited } from "./ask";
import { gapWork } from "./facts";
import { someText, text, upTo } from "./lenient";
import type { StudioService } from "./studio-service";
import { type Claim, verifyClaims } from "./verify";
import { visionForScan } from "./vision";

/**
 * "Built" is the one claim that hides work: a capability the code calls built gets no epics and
 * no review, so a wrong one is a missing feature no screen shows. So the code's word is checked
 * against what the vision asks of each capability: a batched call writes its target in one line,
 * then the files that would do it are read against that target (`verify.ts`), as for any gap. A
 * whole gap analysis checks first, so the panel works from the outcome; reading the view checks
 * what changed since. The person can confirm what's built, say it isn't, or trust the check. A
 * capability that falls short of its target turns partly built (not built when its only code is
 * reads, styling or stubs), and the missing part goes to Decisions as work, like any other gap;
 * one the files don't settle stays as the read said, and says so. Partly built ones are checked
 * too, so one whose every part works turns built. This runs after the code reads and never
 * changes them: their prompts and saved answers stay as they were.
 */

/** Capabilities given a target in one request, and requests at the same time. */
const BATCH = 25;
const LANES = 3;
/** Prefix of the gap work a check or the person's "no" adds. */
const WORK = "built-check:";
/** Part of the fingerprint: a new way of checking judges again what an earlier one settled. */
const METHOD = "files-3";

const Targets = z.object({
  items: upTo(
    z.object({ id: someText(200), target: text(300).nullable().default(null).catch(null) }),
    BATCH,
  ).default([]),
});

/** Fingerprint of what a capability was judged on: its code evidence and the vision. */
export function basisOf(cap: StudioCapability, vision: string): string {
  return createHash("sha1")
    .update(`${METHOD}\n${[...cap.evidence].sort().join(",")}\n${vision}`)
    .digest("hex")
    .slice(0, 16);
}

/** Partly built or not built only because an earlier check found it short. */
const byCheck = (c: StudioCapability) =>
  (c.state === "partial" || c.state === "missing") &&
  c.builtCheck?.verdict === "short" &&
  c.gap?.line === gapLine(c.builtCheck.why);

/**
 * Whether the code's word on a capability is checked: built or partly built as the read says, or
 * held back by an earlier check. What nothing does yet has nothing to check.
 */
const checkable = (c: StudioCapability) =>
  c.state === "built" || c.state === "partial" || byCheck(c);

/** Capabilities still to check: never checked, or their evidence or the vision changed. */
function unchecked(doc: StudioDoc, vision: string): StudioCapability[] {
  return doc.domains
    .flatMap((d) => d.capabilities)
    .filter(
      (c) =>
        checkable(c) &&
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
        next.state !== "built" && !waiting && gapWork(WORK, `${WORK}${id}`, d.name, next);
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

const gapLine = (why: string) => why.slice(0, 1_000) || "Not fully built yet";

/** Short of its target: partly built, with the missing part as its gap. */
const short = (c: StudioCapability, why: string): StudioCapability => ({
  ...c,
  state: "partial",
  gap: { impact: "medium", line: gapLine(why), goalId: null },
});

const triedKey = (projectId: string, c: StudioCapability, vision: string) =>
  `${projectId}:${c.id}@${basisOf(c, vision)}`;

export interface BuiltCheckOptions {
  /** Only these capabilities; every one when absent. */
  only?: Set<string>;
  onUsage?: (u: StudioUsage) => void;
  /** Whether the run it is part of still goes on. */
  running?: () => boolean;
}

export class StudioBuiltCheckWork {
  /** What was asked this session, so a failed call isn't retried on every read. */
  private readonly tried = new Set<string>();
  /** The check going on in each project, so a gap analysis waits for it instead of repeating it. */
  private readonly going = new Map<string, Promise<void>>();

  constructor(private readonly studio: StudioService) {}

  /** Start checking built capabilities against the vision, once, when some are unchecked. */
  maybeStart(projectId: string, doc: StudioDoc): void {
    const vision = visionForScan(this.studio.deps.project(projectId));
    if (!vision || this.studio.anyRunning(projectId, "")) return;
    const todo = unchecked(doc, vision.text).filter(
      (c) => !this.tried.has(triedKey(projectId, c, vision.text)),
    );
    if (todo.length === 0) return;
    this.studio.runInBackground(projectId, "built-check", () => {
      const work = this.check(projectId, vision.text, todo, {});
      this.going.set(projectId, work);
      return work.finally(() => this.going.delete(projectId));
    });
  }

  /** Check what is unchecked now and wait for it: the first step of a gap analysis. */
  async settle(projectId: string, opts: BuiltCheckOptions): Promise<void> {
    await this.going.get(projectId)?.catch(() => {});
    const vision = visionForScan(this.studio.deps.project(projectId));
    if (!vision) return;
    const todo = unchecked(this.studio.doc(projectId), vision.text).filter(
      (c) => !opts.only || opts.only.has(c.id),
    );
    if (todo.length > 0) await this.check(projectId, vision.text, todo, opts);
  }

  private async check(
    projectId: string,
    vision: string,
    todo: StudioCapability[],
    opts: BuiltCheckOptions,
  ): Promise<void> {
    for (const c of todo) this.tried.add(triedKey(projectId, c, vision));
    const targets = await this.targets(projectId, vision, todo, opts);
    const byId = new Map(todo.map((c) => [c.id, c]));
    const claims: Claim[] = [];
    for (const [id, target] of targets) {
      const c = byId.get(id);
      if (!c) continue;
      const today = `${c.summary ? ` Said to be there today: ${c.summary}` : ""}${c.state === "partial" && c.gap?.line && !byCheck(c) ? ` The code read found unfinished: ${c.gap.line}` : ""}`;
      // The vision asks nothing of it, so what it is said to do is its target; the files still say
      // whether it does, as a page that fails when used is no more built for not being asked for.
      claims.push({ id, name: c.name, detail: target ? `${target}${today}` : c.summary || c.name });
    }
    if (claims.length === 0) return;
    await verifyClaims(this.studio, projectId, claims, {
      // From the evals: the map called capabilities built that had only part of their code.
      rules: [
        'Built means every part it is asked to do has working code behind it, across every service and the front end, from what the person sees to where it is stored or sent. "partial" when only some parts do; "missing" when the only code is reads, styling, placeholders or stubs.',
      ],
      wide: true,
      onUsage: opts.onUsage ?? (() => {}),
      running: opts.running,
      onVerdict: (claim, v) => {
        const c = byId.get(claim.id);
        if (!v || !c || (opts.running && !opts.running())) return;
        const verdict = v.state === "built" ? "meets" : v.state === "unsure" ? "unsure" : "short";
        const why = verdict === "meets" ? "" : v.line.trim();
        const target = targets.get(c.id) || c.summary || c.name;
        this.record(projectId, vision, c, target, verdict, why, v.state === "missing");
      },
    });
  }

  /** What the vision asks of each capability, null when it says nothing about it. */
  private async targets(
    projectId: string,
    vision: string,
    todo: StudioCapability[],
    opts: BuiltCheckOptions,
  ): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>();
    const batches: StudioCapability[][] = [];
    for (let n = 0; n < todo.length; n += BATCH) batches.push(todo.slice(n, n + BATCH));
    await eachLimited(batches, LANES, async (batch) => {
      if (opts.running && !opts.running()) return;
      const asked = await askJson(
        this.studio,
        projectId,
        "studio.built-check",
        "You say what a product's vision asks of each thing it does. Answer with one JSON object and nothing else.",
        [
          "Below is a product's vision, then capabilities its code is said to have.",
          'For each capability, write its "target": what the vision asks of it, in one line under 200 characters.',
          "Keep to what the vision says of that capability: leave out what it asks of another one in the list, and add nothing it doesn't say.",
          "When the vision says nothing about a capability, its target is null.",
          "",
          'Answer as {"items": [{"id", "target"}]}, one per capability, with the id as given.',
          "",
          "# Vision",
          vision,
          "",
          "# Capabilities",
          ...batch.map((c) => `[${c.id}] ${c.name}${c.summary ? `: ${c.summary}` : ""}`),
        ].join("\n"),
        Targets,
        { onUsage: opts.onUsage },
      );
      if (!asked.ok) return;
      const ids = new Set(batch.map((c) => c.id));
      for (const i of asked.data.items) if (ids.has(i.id)) out.set(i.id, i.target?.trim() || null);
    });
    return out;
  }

  /** Keep a verdict; the person's word, given while the check ran, stands. */
  private record(
    projectId: string,
    vision: string,
    judged: StudioCapability,
    target: string,
    verdict: StudioBuiltCheck["verdict"],
    why: string,
    none = false,
  ): void {
    const builtCheck = {
      verdict,
      why,
      basis: basisOf(judged, vision),
      at: this.studio.now().toISOString(),
    };
    this.studio.update(projectId, (d) =>
      withCap(d, judged.id, (c) => {
        if (!checkable(c) || c.confirmed === "yes" || c.confirmed === "no") return c;
        const checked = { ...c, target: target.slice(0, 1_000), builtCheck };
        if (verdict === "short") {
          const shortOf = short(checked, why);
          return none ? { ...shortOf, state: "missing" as const } : shortOf;
        }
        // Unsure keeps what the read said, unless only an earlier check had held it back.
        if (verdict === "unsure" && c.state !== "built" && !byCheck(c)) return checked;
        return { ...checked, state: "built" as const, gap: null };
      }),
    );
  }

  /** The person's word on capabilities the code calls built. */
  /**
   * The person's word that capabilities are new in this app (the old app has nothing like them),
   * or taking it back. A new capability is no parity gap and counts in no parity share.
   */
  markNew(projectId: string, req: MarkStudioNewRequest): StudioView {
    const doc = this.studio.doc(projectId);
    const known = new Set(doc.domains.flatMap((d) => d.capabilities.map((c) => c.id)));
    const missing = req.capabilityIds.find((id) => !known.has(id));
    if (missing) throw badRequest(`No capability ${missing}`, "studio_capability_not_found");
    this.studio.update(projectId, (d) =>
      req.capabilityIds.reduce(
        (out, id) => withCap(out, id, (c) => ({ ...c, newInApp: req.newInApp })),
        d,
      ),
    );
    return this.studio.view(projectId);
  }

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
