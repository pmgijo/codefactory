import { createHash } from "node:crypto";
import {
  STUDIO_CODE_SOURCE,
  type StudioAppProfile,
  type StudioArea,
  StudioAsIsCapability,
  type StudioCodebase,
  StudioCodeRole,
  type StudioEvidence,
  type StudioUsage,
} from "@codefactory/contracts";
import { z } from "zod";
import { fileOf } from "./area-scope";
import { askJson } from "./ask";
import { READ_SYSTEM } from "./code-read";
import { someText, text, upTo } from "./lenient";
import { partCovers } from "./reading-parts";
import type { StudioService } from "./studio-service";

/**
 * The parts of the codebase, rolled up into what the product does today: business areas and
 * their capabilities, each with the parts that do it, where, and what of it is unfinished. Names
 * already on the map are reused, and parts and places the units don't have are dropped.
 */

type AsIs = StudioCodebase["asIs"];
/** Characters of findings one roll-up request holds. */
const GROUP_CHARS = 200_000;

const RollUp = z.object({
  domains: upTo(
    z.object({
      name: someText(200),
      capabilities: upTo(
        z.object({
          name: someText(200),
          summary: text(1_000).default(""),
          units: upTo(someText(200), 20).default([]),
          at: upTo(someText(300), 5).default([]),
          /** What each place in "at" is to it, by position. */
          roles: upTo(StudioCodeRole.catch("main"), 5).default([]),
          unfinished: upTo(someText(500), 10).default([]),
        }),
        80,
      ).default([]),
    }),
    40,
  ),
});

function rollUpPrompt(
  profiles: StudioAppProfile[],
  names: string[],
  area: StudioArea | null,
): string {
  const line = (i: { name: string; at: string }) => `- ${i.name}${i.at ? ` (${i.at})` : ""}`;
  return [
    area?.kind === "area"
      ? `Below is what the code of one area of a product does: "${area.name}"${area.summary ? ` (${area.summary})` : ""}. List the capabilities people have in it, under that one area.`
      : "Below is what the parts of a codebase do. Turn it into a map of what the product does today: business areas, each with the capabilities people have.",
    "- A capability is a job: something a person using the product can do or get, in the product's own words, such as \"Export a report\". The same job found in several parts (a screen, its admin page, its endpoint) is one capability, and so are small variations of one thing. Plumbing isn't one.",
    '- Name each capability by the job its code does here. When two different jobs share a noun (such as "assessment"), name each by its verb and object, such as "Run RIDE credit assessment" and "Assess serviceability".',
    '- For each: "summary" (one sentence), "units" (the parts that do it, as named in the headings), "at" (up to 5 path:line places from the lists), and "roles": for each place in "at", in order, "main" when that code does the job (an API, a service, an agent) or "supporting" when it only shows or feeds it (screens, stubs, fixtures, config, generated clients).',
    '- "unfinished": what of it doesn\'t work yet, from the unfinished lists, one short sentence each. Put each unfinished thing under the one capability it belongs to.',
    names.length
      ? "- The map already has the names below. Reuse a name only when this code does that same job, not merely something related; otherwise give a new name that says what this code does."
      : "",
    "Only what the parts below show.",
    "",
    'Answer as {"domains": [{"name", "capabilities": [{"name", "summary", "units": [], "at": [], "roles": [], "unfinished": []}]}]}.',
    "",
    names.length ? `## Names on the map\n${names.map((n) => `- ${n}`).join("\n")}\n` : "",
    ...profiles.map((p) =>
      [
        `## ${p.module}: ${p.purpose}`,
        ...p.features.map(line),
        p.unfinished.length ? "Unfinished:" : "",
        ...p.unfinished.map(line),
        p.features.length === 0 ? p.endpoints.slice(0, 80).map(line).join("\n") : "",
      ]
        .filter(Boolean)
        .join("\n"),
    ),
  ]
    .filter((l, i, all) => l !== "" || all[i - 1] !== "")
    .join("\n");
}

/** Roll the profiles up; null when no agent could. */
export async function rollUp(
  studio: StudioService,
  projectId: string,
  profiles: StudioAppProfile[],
  names: string[],
  area: StudioArea | null,
  onUsage: (u: StudioUsage) => void,
  /** Told before each batch of parts, counted from 1, so the step can show how far it is. */
  onBatch: (n: number, of: number) => void = () => {},
): Promise<AsIs | null> {
  const own = profiles.filter((p) => !p.support);
  const use = own.length > 0 ? own : profiles;
  const found: AsIs = [];
  const known = [...names];
  // Too much for one request: a group of parts at a time, each told the names used so far.
  const batches = groups(use);
  for (const [i, group] of batches.entries()) {
    onBatch(i + 1, batches.length);
    const asked = await askJson(
      studio,
      projectId,
      "studio.codebase.map",
      READ_SYSTEM,
      rollUpPrompt(group, known, area),
      RollUp,
      { onUsage, reuse: true },
    );
    if (!asked.ok) return null;
    found.push(
      ...asked.data.domains.map((d) => ({
        name: area?.kind === "area" ? area.name : d.name,
        capabilities: d.capabilities.map((c) => StudioAsIsCapability.parse(c)),
      })),
    );
    known.push(...asked.data.domains.flatMap((d) => d.capabilities.map((c) => c.name)));
  }
  const modules = new Set(profiles.map((p) => p.module));
  return mergeAreas(found)
    .map((d) => ({
      ...d,
      capabilities: d.capabilities.map((c) => ({
        ...c,
        // Only parts that exist: a part the answer made up is replaced by where its files are.
        units: [
          ...new Set([
            ...c.units.filter((u) => modules.has(u)),
            ...c.at.flatMap((a) =>
              profiles.filter((p) => partCovers(p, fileOf(a))).map((p) => p.module),
            ),
          ]),
        ],
      })),
    }))
    .filter((d) => d.capabilities.length > 0);
}

/** The parts in groups one request can hold. */
function groups(profiles: StudioAppProfile[]): StudioAppProfile[][] {
  const out: StudioAppProfile[][] = [[]];
  let n = 0;
  for (const p of profiles) {
    const size = [...p.features, ...p.unfinished].reduce(
      (s, i) => s + i.name.length + i.at.length + 6,
      p.purpose.length,
    );
    if (n > 0 && n + size > GROUP_CHARS) {
      out.push([]);
      n = 0;
    }
    out.at(-1)?.push(p);
    n += size;
  }
  return out;
}

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** Two entries' code places joined, each keeping its role; up to 10. */
function joinPlaces(
  a: Pick<StudioAsIsCapability, "at" | "roles">,
  b: Pick<StudioAsIsCapability, "at" | "roles">,
): Pick<StudioAsIsCapability, "at" | "roles"> {
  const places = new Map<string, StudioCodeRole>();
  for (const c of [a, b])
    c.at.forEach((at, i) => {
      if (!places.has(at)) places.set(at, c.roles[i] ?? "main");
    });
  const kept = [...places].slice(0, 10);
  return { at: kept.map(([at]) => at), roles: kept.map(([, r]) => r) };
}

/** Areas of one name joined, and in each the capabilities of one name. */
export function mergeAreas(areas: AsIs): AsIs {
  const out = new Map<string, AsIs[number]>();
  for (const d of areas) {
    const was = out.get(key(d.name)) ?? { name: d.name, capabilities: [] };
    const caps = new Map(was.capabilities.map((c) => [key(c.name), c]));
    for (const c of d.capabilities) {
      const same = caps.get(key(c.name));
      caps.set(
        key(c.name),
        same
          ? {
              ...same,
              units: [...new Set([...same.units, ...c.units])].slice(0, 20),
              ...joinPlaces(same, c),
              unfinished: [...new Set([...same.unfinished, ...c.unfinished])].slice(0, 10),
              reconciled: same.reconciled ?? c.reconciled,
              alsoIn: [...new Set([...same.alsoIn, ...c.alsoIn])].slice(0, 20),
            }
          : c,
      );
    }
    out.set(key(d.name), { ...was, capabilities: [...caps.values()] });
  }
  return [...out.values()];
}

/** The code's findings: what each part does and what of it is unfinished, with where. */
export function evidenceOf(p: StudioAppProfile, at: string): StudioEvidence[] {
  if (p.support) return [];
  const name = p.module === "." ? "The codebase" : p.module;
  // An id from the words, so what cites a finding still does after the code is read again.
  const make = (claim: string, where: string): StudioEvidence => ({
    id: `app:${p.module}:${createHash("sha1").update(claim).digest("hex").slice(0, 10)}`,
    sourceId: STUDIO_CODE_SOURCE,
    location: where || p.module,
    claim: claim.slice(0, 1_000),
    kind: "code",
    capabilityId: null,
    at,
  });
  return [
    ...p.unfinished.map((f) => make(`Not finished in ${name}: ${f.name}`, f.at)),
    ...p.features.map((f) => make(`${name} does: ${f.name}`, f.at)),
  ];
}
