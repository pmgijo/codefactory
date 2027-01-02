import { createHash } from "node:crypto";
import type {
  RestoreStudioScopesRequest,
  SetStudioFocusRequest,
  SetStudioScopeRequest,
  SetStudioScopesRequest,
  StudioDoc,
  StudioFocus,
  StudioLegacyModule,
  StudioScope,
  StudioView,
  StudioScopeTagging as Tagging,
} from "@codefactory/contracts";
import { scopeChoices } from "@codefactory/contracts";
import { z } from "zod";
import { badRequest, conflict } from "../errors";
import { askJson, eachLimited } from "./ask";
import { readInventory, writeModule } from "./legacy-files";
import { text, upTo } from "./lenient";
import { needsArea, placeAreas } from "./scope-areas";
import type { StudioService } from "./studio-service";
import { visionForScan } from "./vision";

/**
 * Tagging what both apps do with the product and journey it serves ("Home loan", "Top-up"), or
 * as shared by every product, so a project that builds one part of a larger business can focus
 * on it. It runs after matching, on what was already read (names, summaries, steps and rules),
 * never reading code again. Where a matched old feature and new capability are tagged apart, or
 * the agents weren't sure, the tag waits for the person. Changing the focus only filters.
 */

const BATCH = 60;
const SYSTEM =
  "You sort the features of a business application by the product and customer journey they serve. Answer with one JSON object and nothing else.";

/**
 * Rules from the evals, for what is tagged from now on (what the agents tagged before keeps its
 * saved answer until the person asks to tag again).
 */
const TAG_RULES = [
  'A generic piece used by several products, such as shared form parts, a common account model or a status filter across products, is "shared", not left without a product.',
  "Tag a feature shared only when the text shows several products use it; a feature for one product, such as one product's pricing editor, gets that product.",
  "When the text never refers to a product or a journey, leave both empty and shared false: don't default to shared or to an origination journey.",
];

const Tags = z.object({
  items: upTo(
    z.object({
      n: z.coerce.number(),
      product: text(80).catch(""),
      journey: text(80).catch(""),
      shared: z.boolean().catch(false),
      confidence: z.enum(["high", "medium", "low"]).catch("medium"),
    }),
    BATCH * 2,
  ),
});

const Focus = z.object({
  label: text(120),
  products: upTo(text(80), 10),
  journeys: upTo(text(80), 10),
});

type Item = { key: string; line: string; scope: StudioScope | null };

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function oldItems(inventory: StudioLegacyModule[]): Item[] {
  return inventory.flatMap((m) =>
    m.features
      .filter((f) => f.treatment !== "retire")
      .map((f) => ({
        key: `f:${f.id}`,
        scope: f.scope,
        line: [
          `[old app, ${m.module}] ${f.name}`,
          f.summary && `: ${cut(f.summary, 200)}`,
          f.steps.length > 0 &&
            `. Steps: ${f.steps
              .slice(0, 3)
              .map((s) => cut(s, 80))
              .join("; ")}`,
          f.rules.length > 0 &&
            `. Rules: ${f.rules
              .slice(0, 3)
              .map((r) => cut(r.statement, 100))
              .join("; ")}`,
        ]
          .filter(Boolean)
          .join(""),
      })),
  );
}

function newItems(doc: StudioDoc): Item[] {
  return doc.domains.flatMap((d) =>
    d.capabilities.map((c) => ({
      key: `c:${c.id}`,
      scope: c.scope,
      line: `[new app] ${d.name} > ${c.name}${c.summary ? `: ${cut(c.summary, 200)}` : ""}`,
    })),
  );
}

/**
 * A fingerprint of what there is to tag, or null until matching has run: the matching basis and
 * the new app's capabilities only. A feature retired or placed by the person changes only that
 * feature, never the whole pass, and what is tagged already is never asked again (`tagAll`).
 */
export function scopeBasis(doc: StudioDoc): string | null {
  if (doc.legacyMatch?.status !== "done") return null;
  const caps = doc.domains.flatMap((d) => d.capabilities.map((c) => `c:${c.id}`)).sort();
  return createHash("sha1")
    .update(`${doc.legacyMatch.basis}\n${caps.join("\n")}`)
    .digest("hex")
    .slice(0, 16);
}

export class StudioScopeTagger {
  /** Area passes tried in this run of the server, so one that fails isn't started on every view. */
  private readonly areasTried = new Set<string>();

  constructor(private readonly studio: StudioService) {}

  private root(projectId: string) {
    return this.studio.deps.project(projectId).path;
  }

  private set(projectId: string, t: Partial<Tagging>) {
    const at = this.studio.now().toISOString();
    this.studio.update(projectId, (d) => ({
      ...d,
      scopeTagging: {
        status: "tagging",
        basis: "",
        step: null,
        error: null,
        at,
        ...d.scopeTagging,
        ...t,
      },
    }));
  }

  /** Tag what isn't tagged yet once matching has run, and again when either app changes. */
  maybeStart(projectId: string, doc: StudioDoc): void {
    // Cheap checks first: this runs on every view of Studio.
    if (doc.legacyMatch?.status !== "done" || this.studio.isRunning(projectId, "scope")) return;
    let inventory: StudioLegacyModule[];
    try {
      inventory = readInventory(this.root(projectId));
    } catch {
      return;
    }
    const basis = scopeBasis(doc);
    if (!basis) return;
    if (doc.scopeTagging?.basis === basis && doc.scopeTagging.status !== "tagging") {
      // Tagged already: old features without a business area get one, in a light pass.
      if (doc.scopeTagging.status === "done") this.maybeAreas(projectId, basis, inventory);
      return;
    }
    this.set(projectId, {
      status: "tagging",
      basis,
      step: "Tagging what each app does",
      error: null,
    });
    this.studio.runInBackground(projectId, "scope", async () => {
      try {
        await this.tagAll(projectId);
        await this.proposeFocus(projectId);
        this.crossCheck(projectId);
        this.areasTried.add(`${projectId}:${basis}`);
        await this.areas(projectId);
        this.set(projectId, { status: "done", step: null, at: this.studio.now().toISOString() });
      } catch (error) {
        this.set(projectId, { status: "failed", step: null, error: String(error) });
      }
    });
  }

  private maybeAreas(projectId: string, basis: string, inventory: StudioLegacyModule[]) {
    const key = `${projectId}:${basis}`;
    if (this.areasTried.has(key) || needsArea(inventory).length === 0) return;
    this.areasTried.add(key);
    this.studio.runInBackground(projectId, "scope", () => this.areas(projectId).catch(() => {}));
  }

  /** Place old features in business areas; only the step line shows it, the tags stay done. */
  private areas(projectId: string) {
    return placeAreas(
      this.studio,
      projectId,
      this.root(projectId),
      (scopeOf) => this.save(projectId, scopeOf),
      (step) => this.set(projectId, { step }),
    );
  }

  /**
   * Tag again everything the person hasn't confirmed, with the latest rules (their ask, from
   * Evals): confirmed tags stay, the rest may change. 409 while tagging runs.
   */
  retag(projectId: string): StudioView {
    if (this.studio.isRunning(projectId, "scope"))
      throw conflict("Tagging is already running", "studio_scope_running");
    this.set(projectId, {
      status: "tagging",
      step: "Tagging again with the latest rules",
      error: null,
    });
    this.studio.runInBackground(projectId, "scope", async () => {
      try {
        await this.tagAll(projectId, true);
        this.crossCheck(projectId);
        this.set(projectId, { status: "done", step: null, at: this.studio.now().toISOString() });
      } catch (error) {
        this.set(projectId, { status: "failed", step: null, error: String(error) });
      }
    });
    return this.studio.view(projectId);
  }

  /**
   * Tag what has no tag yet, so a restart or a new pass asks nothing again for what is tagged;
   * when the person asks (`latest`), everything they haven't confirmed, with the latest rules.
   * Each batch's tags are saved as soon as it answers, so a restart keeps what was done.
   */
  private async tagAll(projectId: string, latest = false) {
    const root = this.root(projectId);
    const doc = this.studio.doc(projectId);
    const inventory = readInventory(root);
    const all = [...oldItems(inventory), ...newItems(doc)];
    const todo = all.filter((i) => (latest ? !i.scope?.confirmed : !i.scope));
    if (todo.length === 0) return;
    const batches: Item[][] = [];
    for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
    // The names given so far, the ones already saved included, so new tags reuse them.
    const tags = new Map<string, StudioScope>(
      all.flatMap((i) => (i.scope && !latest ? [[i.key, i.scope] as const] : [])),
    );
    const known = () => {
      const c = scopeChoices([...tags.values()]);
      return { products: c.products.map((p) => p.name), journeys: c.journeys.map((j) => j.name) };
    };
    let done = 0;
    const ask = async (batch: Item[]) => {
      const names = known();
      const asked = await askJson(
        this.studio,
        projectId,
        "studio.scope.tag",
        SYSTEM,
        [
          "For each feature below, say which product it serves (such as a home loan, a credit card or a personal loan) and which customer journey (such as origination, top-up, variation or servicing).",
          'Set "shared" to true for what every product uses alike, such as identity checks, the credit bureau, document storage or sign-in; then product and journey may be empty.',
          "Use short names in Title Case. Leave a name empty when the text doesn't tell. Set confidence to low when you are guessing.",
          ...TAG_RULES,
          names.products.length > 0
            ? `Reuse these names where they fit: products ${names.products.join(", ")}; journeys ${names.journeys.join(", ") || "none yet"}.`
            : "",
          "",
          'Answer as {"items": [{"n", "product", "journey", "shared", "confidence"}]}, one per feature.',
          "",
          ...batch.map((it, i) => `${i + 1}. ${it.line}`),
        ]
          .filter((l, i, all) => l !== "" || all[i - 1] !== "")
          .join("\n"),
        Tags,
        { reuse: true },
      );
      const mine = new Map<string, StudioScope>();
      if (asked.ok)
        for (const t of asked.data.items) {
          const it = batch[t.n - 1];
          if (!it) continue;
          const tag: StudioScope = {
            product: t.shared ? "" : t.product,
            journey: t.shared ? "" : t.journey,
            shared: t.shared,
            confidence: t.confidence,
            confirmed: false,
            flag: null,
          };
          tags.set(it.key, tag);
          mine.set(it.key, tag);
        }
      // Saved now, so a restart or a new pass keeps this batch. A business area placed earlier
      // stays: tagging is about product and journey.
      if (mine.size > 0)
        this.save(projectId, (key, was) => {
          const t = mine.get(key);
          return t && was?.area !== undefined ? { ...t, area: was.area } : t;
        });
      done += batch.length;
      this.set(projectId, { step: `Tagging what each app does: ${done} of ${todo.length}` });
    };
    // The first batch alone, so the rest reuse its names.
    const [first, ...rest] = batches;
    if (first) await ask(first);
    await eachLimited(rest, 3, ask);
  }

  /** Write tags (or changes to them) to the old app's files and the map. */
  private save(
    projectId: string,
    scopeOf: (key: string, was: StudioScope | null) => StudioScope | null | undefined,
  ) {
    const root = this.root(projectId);
    for (const m of readInventory(root)) {
      let changed = false;
      const features = m.features.map((f) => {
        const next = scopeOf(`f:${f.id}`, f.scope);
        if (next === undefined || JSON.stringify(next) === JSON.stringify(f.scope)) return f;
        changed = true;
        return { ...f, scope: next };
      });
      if (changed) writeModule(root, { ...m, features });
    }
    this.studio.update(projectId, (d) => ({
      ...d,
      domains: d.domains.map((dom) => ({
        ...dom,
        capabilities: dom.capabilities.map((c) => {
          const next = scopeOf(`c:${c.id}`, c.scope);
          return next === undefined ? c : { ...c, scope: next };
        }),
      })),
    }));
  }

  /** A first focus from the vision, when there is none: the person changes it in one place. */
  private async proposeFocus(projectId: string) {
    const doc = this.studio.doc(projectId);
    if (doc.focus) return;
    const vision = visionForScan(this.studio.deps.project(projectId));
    if (!vision) return;
    const scopes = [
      ...readInventory(this.root(projectId)).flatMap((m) => m.features.map((f) => f.scope)),
      ...doc.domains.flatMap((d) => d.capabilities.map((c) => c.scope)),
    ];
    const choices = scopeChoices(scopes);
    if (choices.products.length < 2) return;
    const asked = await askJson(
      this.studio,
      projectId,
      "studio.scope.focus",
      SYSTEM,
      [
        "Below is the vision for a new application, and the products and journeys found in the old application it replaces part of.",
        'Say which products and journeys the new application is for, using only names from the lists, and a short label for people, such as "Home loan top-up". Leave journeys empty when it serves every journey of those products.',
        "",
        'Answer as {"label", "products": [], "journeys": []}.',
        "",
        `Products: ${choices.products.map((p) => p.name).join(", ")}`,
        `Journeys: ${choices.journeys.map((j) => j.name).join(", ")}`,
        "",
        "Vision:",
        vision.text.slice(0, 6_000),
      ].join("\n"),
      Focus,
      { reuse: true },
    );
    if (!asked.ok || !asked.data.label) return;
    const pick = (names: string[], from: { name: string }[]) =>
      names.filter((n) => from.some((f) => f.name.toLowerCase() === n.toLowerCase()));
    const products = pick(asked.data.products, choices.products);
    if (products.length === 0) return;
    const focus: StudioFocus = {
      label: asked.data.label,
      products,
      journeys: pick(asked.data.journeys, choices.journeys),
      proposed: true,
    };
    this.studio.update(projectId, (d) => (d.focus ? d : { ...d, focus }));
  }

  /**
   * Where an old feature and the capability it matched are tagged with different products or
   * journeys, or the agents weren't sure, the old feature's tag waits for the person.
   */
  private crossCheck(projectId: string) {
    const doc = this.studio.doc(projectId);
    const caps = new Map(doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, c])));
    const words = (s: StudioScope) =>
      s.shared ? "shared" : [s.product, s.journey].filter(Boolean).join(" · ") || "not told";
    const apart = (a: StudioScope, b: StudioScope) =>
      !a.shared &&
      !b.shared &&
      Boolean(a.product && b.product) &&
      (a.product.toLowerCase() !== b.product.toLowerCase() ||
        Boolean(a.journey && b.journey && a.journey.toLowerCase() !== b.journey.toLowerCase()));
    const flags = new Map<string, string | null>();
    for (const m of readInventory(this.root(projectId)))
      for (const f of m.features) {
        if (!f.scope || f.scope.confirmed) continue;
        const cap = f.capabilityId ? caps.get(f.capabilityId) : undefined;
        const flag =
          cap?.scope && apart(f.scope, cap.scope)
            ? `The new app's ${cap.name} is tagged ${words(cap.scope)}`
            : f.scope.confidence === "low"
              ? "The agents weren't sure"
              : null;
        flags.set(`f:${f.id}`, flag);
      }
    this.save(projectId, (key, was) =>
      was && flags.has(key) ? { ...was, flag: flags.get(key) ?? null } : undefined,
    );
  }

  setFocus(projectId: string, req: SetStudioFocusRequest): StudioView {
    this.studio.update(projectId, (d) => ({
      ...d,
      focus: req.focus ? { ...req.focus, proposed: false } : null,
    }));
    return this.studio.view(projectId);
  }

  /** The person's word on what one old feature or capability serves. */
  setScope(projectId: string, req: SetStudioScopeRequest): StudioView {
    return this.setScopes(projectId, { items: [req] });
  }

  /** Put old features' tags back as they were: the undo of a tap. */
  restoreScopes(projectId: string, req: RestoreStudioScopesRequest): StudioView {
    const back = new Map(req.items.map((i) => [`f:${i.featureId}`, i.scope]));
    this.save(projectId, (k) => (back.has(k) ? (back.get(k) ?? null) : undefined));
    return this.studio.view(projectId);
  }

  /** The person's word on many tags at once, such as a whole group of tags to check. */
  /** Keep the agents' tags as they are: the tags to check stop being a step. No tag changes. */
  keepGuesses(projectId: string): StudioView {
    this.studio.doc(projectId);
    const at = this.studio.now().toISOString();
    this.studio.update(projectId, (d) => ({ ...d, tagGuessesKept: at }));
    return this.studio.view(projectId);
  }

  setScopes(projectId: string, req: SetStudioScopesRequest): StudioView {
    const doc = this.studio.doc(projectId);
    const caps = new Set(doc.domains.flatMap((d) => d.capabilities.map((c) => c.id)));
    const features = new Set(
      readInventory(this.root(projectId)).flatMap((m) => m.features.map((f) => f.id)),
    );
    const asked = new Map<string, SetStudioScopeRequest>();
    for (const r of req.items) {
      const known = r.featureId ? features.has(r.featureId) : caps.has(r.capabilityId ?? "");
      if (!known) throw badRequest("No such feature or capability", "studio_scope_target");
      asked.set(r.featureId ? `f:${r.featureId}` : `c:${r.capabilityId}`, r);
    }
    const scope = (r: SetStudioScopeRequest, was: StudioScope | null): StudioScope => ({
      ...(was?.area !== undefined ? { area: was.area } : {}),
      product: r.shared ? "" : r.product,
      journey: r.shared ? "" : r.journey,
      shared: r.shared,
      confidence: "high",
      confirmed: true,
      flag: null,
    });
    this.save(projectId, (k, was) => {
      const r = asked.get(k);
      return r ? scope(r, was) : undefined;
    });
    return this.studio.view(projectId);
  }
}
