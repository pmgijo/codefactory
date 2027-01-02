import {
  codeRoleAt,
  type ReconcileStudioCodebaseRequest,
  type StudioAsIsCapability,
  type StudioCodebase,
  type StudioUsage,
  type StudioView,
} from "@codefactory/contracts";
import { z } from "zod";
import { badRequest, conflict } from "../errors";
import { askJson } from "./ask";
import { READ_SYSTEM } from "./code-read";
import { upTo } from "./lenient";
import { seedMap } from "./seed-map";
import type { StudioService } from "./studio-service";
import { overlap } from "./value-gate";

/**
 * A capability is a job, not a name. After the code read, entries of several areas that share a
 * name (or nearly: 75% of their words) are asked about, a few groups a call: the same job (one
 * capability with code in several places: one entry stays, in the area with the most main code,
 * and the others are kept as `alsoIn`) or different jobs (each renamed to say what it does). The
 * decision is stored on the entries (`reconciled`), so a re-read keeps it, and only new groups
 * are asked. `applyDecisions` is the same step for decisions given by hand.
 */

type AsIs = StudioCodebase["asIs"];
type Decision = ReconcileStudioCodebaseRequest["decisions"][number];

const GROUPS_PER_CALL = 5;
const NEAR = 0.75;

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export interface Group {
  /** The group's name: its first name, lower case. */
  id: string;
  entries: { area: string; entry: StudioAsIsCapability }[];
}

/** Entries of more than one area that share a name, or nearly. */
export function sharedNames(asIs: AsIs): Group[] {
  const all = asIs.flatMap((d) => d.capabilities.map((entry) => ({ area: d.name, entry })));
  const groups: Group[] = [];
  for (const e of all) {
    const g = groups.find((x) =>
      x.entries.some(
        (o) =>
          key(o.entry.name) === key(e.entry.name) || overlap(o.entry.name, e.entry.name) >= NEAR,
      ),
    );
    if (g) g.entries.push(e);
    else groups.push({ id: key(e.entry.name), entries: [e] });
  }
  return groups.filter((g) => new Set(g.entries.map((e) => key(e.area))).size > 1);
}

const mainCount = (c: StudioAsIsCapability) =>
  c.at.filter((_, i) => codeRoleAt(c, i) === "main").length;

/**
 * Decisions applied to the read, all or nothing: a decision naming an entry the read doesn't
 * have, or "different" without a distinct new name for each entry, is refused (400) and nothing
 * changes. One already applied changes nothing.
 */
export function applyDecisions(
  asIs: AsIs,
  decisions: Decision[],
  /** The map as it is: a same job stays in the area its map capability already lives in. */
  domains: { name: string; capabilities: { name: string }[] }[] = [],
): AsIs {
  let out = asIs.map((d) => ({ ...d, capabilities: [...d.capabilities] }));
  const find = (area: string, name: string) =>
    out.find((d) => key(d.name) === key(area))?.capabilities.find((c) => key(c.name) === key(name));
  for (const dec of decisions) {
    const reconciled = { group: dec.group, same: dec.same };
    if (!dec.same) {
      const names = dec.entries.map((e) => key(e.newName ?? ""));
      if (names.some((n) => !n) || new Set(names).size !== names.length)
        throw badRequest(
          `Each entry of "${dec.group}" needs its own new name`,
          "studio_reconcile_names",
        );
      for (const e of dec.entries) {
        const newName = e.newName as string;
        const done = find(e.area, newName);
        if (done?.reconciled?.group === dec.group) continue;
        const c = find(e.area, e.name);
        if (!c) throw badRequest(`No "${e.name}" in "${e.area}"`, "studio_reconcile_entry");
        out = out.map((d) =>
          key(d.name) !== key(e.area)
            ? d
            : {
                ...d,
                capabilities: d.capabilities.map((x) =>
                  x === c
                    ? {
                        ...x,
                        name: newName,
                        reconciled,
                        // Where it came from, so the map can keep its capability for it.
                        renamedFrom: x.renamedFrom ?? x.name,
                        inherits: e.inherits ?? x.inherits,
                      }
                    : x,
                ),
              },
        );
      }
      continue;
    }
    const found = dec.entries.map((e) => ({ e, c: find(e.area, e.name) }));
    const kept = found.find((f) => f.c?.reconciled?.same && f.c.reconciled.group === dec.group);
    const missing = found.filter(
      (f) => !f.c && !(kept?.c?.alsoIn ?? []).some((a) => key(a) === key(f.e.area)),
    );
    if (missing[0])
      throw badRequest(
        `No "${missing[0].e.name}" in "${missing[0].e.area}"`,
        "studio_reconcile_entry",
      );
    const live = found.filter(
      (f): f is { e: (typeof found)[number]["e"]; c: StudioAsIsCapability } => Boolean(f.c),
    );
    if (live.length <= 1 && kept) continue;
    // The one in the area its map capability already lives in stays, or else the one with the
    // most main code; the others join it.
    const home = domains.find((d) =>
      d.capabilities.some((c) => live.some((f) => key(f.c.name) === key(c.name))),
    );
    const stay =
      (home && live.find((f) => key(f.e.area) === key(home.name))) ??
      [...live].sort((a, b) => mainCount(b.c) - mainCount(a.c))[0];
    if (!stay) continue;
    const others = live.filter((f) => f !== stay);
    const places = new Map<string, StudioAsIsCapability["roles"][number]>();
    for (const { c } of [stay, ...others])
      c.at.forEach((at, i) => {
        if (!places.has(at)) places.set(at, codeRoleAt(c, i));
      });
    const joined: StudioAsIsCapability = {
      ...stay.c,
      units: [...new Set([stay.c, ...others.map((o) => o.c)].flatMap((c) => c.units))].slice(0, 20),
      at: [...places.keys()].slice(0, 10),
      roles: [...places.values()].slice(0, 10),
      unfinished: [
        ...new Set([stay.c, ...others.map((o) => o.c)].flatMap((c) => c.unfinished)),
      ].slice(0, 10),
      reconciled,
      alsoIn: [...new Set([...stay.c.alsoIn, ...others.map((o) => o.e.area)])].slice(0, 20),
    };
    const gone = new Set(others.map((o) => o.c));
    out = out.map((d) => ({
      ...d,
      capabilities: d.capabilities
        .filter((x) => !gone.has(x))
        .map((x) => (x === stay.c ? joined : x)),
    }));
  }
  return out.filter((d) => d.capabilities.length > 0);
}

const Answer = z.object({
  groups: upTo(
    z.object({
      n: z.coerce.number().int().catch(0),
      same: z.boolean().catch(true),
      names: upTo(z.string().trim().max(200), 20).catch([]),
    }),
    GROUPS_PER_CALL * 2,
  ).catch([]),
});

/**
 * Ask about each group not decided yet, `GROUPS_PER_CALL` a call, and apply the answers. A group
 * whose call fails, or whose answer can't be applied, is left as it is.
 */
export async function reconcileAsIs(
  studio: StudioService,
  projectId: string,
  asIs: AsIs,
  onUsage: (u: StudioUsage) => void,
  say: (step: string) => void,
): Promise<AsIs> {
  // A group whose entries were all decided before (by a pass or by hand) isn't asked again.
  const open = sharedNames(asIs).filter((g) => !g.entries.every((e) => e.entry.reconciled));
  let out = asIs;
  const calls = Math.ceil(open.length / GROUPS_PER_CALL);
  for (let i = 0; i < open.length; i += GROUPS_PER_CALL) {
    say(`Telling apart capabilities that share a name: ${i / GROUPS_PER_CALL} of ${calls}`);
    const batch = open.slice(i, i + GROUPS_PER_CALL);
    const asked = await askJson(
      studio,
      projectId,
      "studio.codebase.reconcile",
      READ_SYSTEM,
      [
        "Each numbered group below lists capabilities of an app's code, found in different areas, that share a name.",
        'For each group: do these entries do the same job? Answer "same": true when they are one capability with code in several places (such as a screen and its API), or false when they are different jobs. For different jobs give "names": a distinct name for each entry, in order, saying what it does by its verb and object (such as "Run RIDE credit assessment", "Assess serviceability").',
        "",
        'Answer as {"groups": [{"n", "same", "names": []}]}.',
        "",
        ...batch.flatMap((g, k) => [
          `## Group ${k + 1}`,
          ...g.entries.map(
            ({ area, entry }, j) =>
              `${j + 1}. [${area}] ${entry.name}: ${entry.summary} (units: ${entry.units.join(", ") || "none"}; code: ${entry.at.slice(0, 3).join(", ") || "none"})`,
          ),
          "",
        ]),
      ].join("\n"),
      Answer,
      { onUsage, reuse: true },
    );
    if (!asked.ok) continue;
    for (const a of asked.data.groups) {
      const g = batch[a.n - 1];
      if (!g) continue;
      const decision: Decision = {
        group: g.id,
        same: a.same,
        entries: g.entries.map(({ area, entry }, j) => ({
          area,
          name: entry.name,
          ...(a.same ? {} : { newName: a.names[j] || entry.name }),
        })),
      };
      try {
        out = applyDecisions(out, [decision], studio.doc(projectId).domains);
      } catch {
        // An answer that can't be applied (names not distinct) leaves the group as it was.
      }
    }
  }
  if (open.length > 0) say(`Telling apart capabilities that share a name: ${calls} of ${calls}`);
  return out;
}

/** Decisions kept from the read before: an entry read again under the same area and name. */
export function keepDecisions(was: AsIs, now: AsIs): AsIs {
  const stored = new Map(
    was.flatMap((d) => d.capabilities.map((c) => [`${key(d.name)}|${key(c.name)}`, c] as const)),
  );
  return now.map((d) => ({
    ...d,
    capabilities: d.capabilities.map((c) => {
      const prev = stored.get(`${key(d.name)}|${key(c.name)}`);
      return prev?.reconciled && !c.reconciled
        ? { ...c, reconciled: prev.reconciled, alsoIn: prev.alsoIn }
        : c;
    }),
  }));
}

/**
 * Decisions on capabilities that share a name, applied by hand to a read that already exists
 * (all or none, in one write). 409 while the code is read or a compare runs.
 */
export function reconcileByHand(
  studio: StudioService,
  projectId: string,
  req: ReconcileStudioCodebaseRequest,
): StudioView {
  if (
    studio.anyRunning(projectId, "codebase") ||
    studio.anyRunning(projectId, "area:") ||
    studio.isRunning(projectId, "parity")
  )
    throw conflict("The code is being read or compared", "studio_busy");
  const asIs = studio.doc(projectId).codebase?.asIs;
  if (!asIs) throw badRequest("The code hasn't been read yet", "studio_reconcile_entry");
  const next = applyDecisions(asIs, req.decisions, studio.doc(projectId).domains);
  studio.update(projectId, (d) =>
    d.codebase ? { ...d, codebase: { ...d.codebase, asIs: next } } : d,
  );
  return studio.view(projectId);
}

/**
 * The map put in line with the read as it is (`seedMap`), and nothing else: no read, no
 * matching, no agent. 409 while the code is read, compared, matched or tagged.
 */
export function refreshMap(studio: StudioService, projectId: string): StudioView {
  if (
    studio.anyRunning(projectId, "codebase") ||
    studio.anyRunning(projectId, "area:") ||
    studio.isRunning(projectId, "parity") ||
    studio.isRunning(projectId, "match") ||
    studio.isRunning(projectId, "scope")
  )
    throw conflict("The code is being read, compared, matched or tagged", "studio_busy");
  const doc = studio.doc(projectId);
  const domains = seedMap(doc);
  // Nothing changed: nothing is written.
  if (JSON.stringify(domains) !== JSON.stringify(doc.domains))
    studio.update(projectId, (d) => ({ ...d, domains: seedMap(d) }));
  return studio.view(projectId);
}
