import { basename } from "node:path";
import { STUDIO_CODE_SOURCE, type StudioAppProfile, type StudioDoc } from "@codefactory/contracts";
import type { allStories } from "./stories";

/**
 * What the factory needs beyond the story itself, in a repository of many apps: which apps to
 * change (from where its evidence sits in the code), the sources and policy clauses behind it,
 * a rough size, and what it builds on. Stories are then handed in an order that respects what
 * depends on what (a story whose apps use another waiting story's apps goes after it), then
 * impact, then size, so small valuable work isn't left behind big work.
 */

export type Row = ReturnType<typeof allStories>[number];

/** One app or unit to change, with the files the evidence points at. */
export interface Target {
  module: string;
  files: string[];
}

export interface Where {
  targets: Target[];
  /** "Credit policy, 4.2.1: visits over $1m need a site visit". */
  refs: string[];
  size: "small" | "medium" | "large";
  /** Titles of waiting stories it builds on. */
  buildsOn: string[];
}

const IMPACT = { high: 0.9, medium: 0.6, low: 0.3 } as const;
const RANK = { high: 0, medium: 1, low: 2 } as const;
const SIZE = { small: 0, medium: 1, large: 2 } as const;

const pathOf = (location: string) => location.replace(/:\d+(?::\d+)?$/, "").replace(/^\.\//, "");

/** The unit a path sits in: the one whose folder is the longest prefix of it. */
function unitOf(path: string, profiles: StudioAppProfile[]): string | null {
  let best: string | null = null;
  for (const p of profiles) {
    const roots = p.folders.length > 0 ? p.folders : [p.module];
    for (const r of roots) {
      const root = r.replace(/\/+$/, "");
      if ((path === root || path.startsWith(`${root}/`)) && (!best || root.length > best.length))
        best = p.module;
    }
  }
  return best;
}

/** The units a story lands in, from its own and its capability's code evidence. */
export function targetsOf(doc: StudioDoc, row: Row): Target[] {
  const ids = new Set([...row.story.evidence, ...row.capability.evidence]);
  const byUnit = new Map<string, Set<string>>();
  for (const e of doc.evidence) {
    if (!ids.has(e.id) || e.sourceId !== STUDIO_CODE_SOURCE || !e.location) continue;
    const path = pathOf(e.location);
    const unit = unitOf(path, doc.appProfiles);
    if (!unit) continue;
    const files = byUnit.get(unit) ?? new Set<string>();
    files.add(path);
    byUnit.set(unit, files);
  }
  return [...byUnit.entries()]
    .sort((a, b) => b[1].size - a[1].size)
    .slice(0, 5)
    .map(([module, files]) => ({ module, files: [...files].slice(0, 5) }));
}

/** The sources and clauses behind a story, as lines. */
function refsOf(doc: StudioDoc, row: Row): string[] {
  const ids = new Set([...row.story.evidence, ...row.capability.evidence]);
  const titles = new Map(doc.sources.map((s) => [s.id, s.title]));
  return doc.evidence
    .filter((e) => ids.has(e.id) && e.sourceId !== STUDIO_CODE_SOURCE)
    .slice(0, 8)
    .map((e) => {
      const from = [titles.get(e.sourceId), e.location].filter(Boolean).join(", ");
      return `${from ? `${from}: ` : ""}${e.claim}`.slice(0, 400);
    });
}

function sizeOf(row: Row, targets: Target[]): Where["size"] {
  const files = targets.reduce((n, t) => n + t.files.length, 0);
  const weight = row.story.acceptanceCriteria.length + files + targets.length * 2;
  return weight <= 4 ? "small" : weight <= 9 ? "medium" : "large";
}

/** Which units each unit depends on, from the profiles, matched by folder or last name. */
function unitDeps(profiles: StudioAppProfile[]): Map<string, Set<string>> {
  const named = new Map<string, string>();
  for (const p of profiles) {
    named.set(p.module.toLowerCase(), p.module);
    named.set(basename(p.module).toLowerCase(), p.module);
  }
  const out = new Map<string, Set<string>>();
  for (const p of profiles) {
    const deps = new Set<string>();
    for (const d of p.dependsOn) {
      const name = d.toLowerCase().replace(/^@[^/]+\//, "");
      const hit = named.get(name) ?? named.get(basename(name));
      if (hit && hit !== p.module) deps.add(hit);
    }
    out.set(p.module, deps);
  }
  return out;
}

/**
 * For each story among `rows`, the others it builds on: one whose apps its own apps depend on.
 * Two that depend on each other's apps build on neither, so neither waits for the other.
 */
export function prerequisites(doc: StudioDoc, rows: Row[]): Map<string, Row[]> {
  const deps = unitDeps(doc.appProfiles);
  const units = new Map(rows.map((r) => [r.story.id, targetsOf(doc, r).map((t) => t.module)]));
  const uses = (a: Row, b: Row) => {
    const mine = units.get(a.story.id) ?? [];
    const theirs = new Set(units.get(b.story.id) ?? []);
    return mine.some((u) => !theirs.has(u) && [...(deps.get(u) ?? [])].some((d) => theirs.has(d)));
  };
  const out = new Map<string, Row[]>();
  for (const a of rows)
    out.set(
      a.story.id,
      rows.filter((b) => b.story.id !== a.story.id && uses(a, b) && !uses(b, a)),
    );
  return out;
}

/** What goes onto a handed story beyond the story itself. */
export function whereOf(doc: StudioDoc, row: Row, buildsOn: Row[] = []): Where {
  const targets = targetsOf(doc, row);
  return {
    targets,
    refs: refsOf(doc, row),
    size: sizeOf(row, targets),
    buildsOn: buildsOn.map((b) => b.story.title),
  };
}

/** The lines `whereOf` adds to the factory item's description. */
export function whereLines(where: Where): string[] {
  return [
    ...(where.targets.length > 0
      ? [
          "",
          "## Where to change it",
          ...where.targets.map(
            (t) => `- ${t.module}${t.files.length > 0 ? ` (${t.files.join(", ")})` : ""}`,
          ),
        ]
      : []),
    ...(where.refs.length > 0
      ? ["", "## Why: what the sources say", ...where.refs.map((r) => `- ${r}`)]
      : []),
    ...(where.buildsOn.length > 0
      ? ["", `Builds on: ${where.buildsOn.join("; ")}. Those go first.`]
      : []),
    "",
    `Size: ${where.size}.`,
  ];
}

/**
 * The order to hand `rows` in: a story after what it builds on, then higher impact, then
 * smaller, then backlog order. Each gets a factory score no higher than what it builds on, so
 * the factory, which takes work by score, keeps that order too.
 */
export function planOrder(
  doc: StudioDoc,
  rows: Row[],
): { row: Row; score: number; where: Where }[] {
  const pre = prerequisites(doc, rows);
  const info = new Map(rows.map((r) => [r.story.id, whereOf(doc, r, pre.get(r.story.id))]));
  const impact = (r: Row) => r.capability.gap?.impact ?? "low";
  const backlog = (r: Row) => rows.indexOf(r);
  const byValue = [...rows].sort(
    (a, b) =>
      RANK[impact(a)] - RANK[impact(b)] ||
      SIZE[info.get(a.story.id)?.size ?? "medium"] - SIZE[info.get(b.story.id)?.size ?? "medium"] ||
      backlog(a) - backlog(b),
  );
  // Foundations first: take the most valuable story whose prerequisites are all placed.
  const placed: Row[] = [];
  const left = new Set(byValue);
  while (left.size > 0) {
    const next =
      byValue.find((r) => left.has(r) && (pre.get(r.story.id) ?? []).every((p) => !left.has(p))) ??
      byValue.find((r) => left.has(r));
    if (!next) break;
    placed.push(next);
    left.delete(next);
  }
  const scores = new Map<string, number>();
  return placed.map((row) => {
    const floor = Math.min(
      ...(pre.get(row.story.id) ?? []).map((p) => (scores.get(p.story.id) ?? 1) - 0.01),
    );
    const score = Math.max(0.01, Math.min(IMPACT[impact(row)], floor));
    scores.set(row.story.id, score);
    return { row, score: Math.round(score * 100) / 100, where: info.get(row.story.id) as Where };
  });
}
