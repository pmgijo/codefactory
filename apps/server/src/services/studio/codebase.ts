import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { basename, extname, join, relative, sep } from "node:path";
import {
  addStudioUsage,
  STUDIO_CODE_SOURCE,
  STUDIO_NO_USAGE,
  type StudioAppProfile,
  type StudioCodebase,
  type StudioDoc,
  type StudioEvidence,
  type StudioUsage,
  type StudioView,
} from "@codefactory/contracts";
import { z } from "zod";
import { conflict } from "../errors";
import { askJson, eachLimited } from "./ask";
import { CODE_EXT } from "./legacy-files";
import { someText, text, upTo } from "./lenient";
import { readText, walk } from "./material";
import type { StudioService } from "./studio-service";
import { detectUnits } from "./units";

/**
 * The codebase step: the repository's current state, read once and kept. One agent per unit (an
 * app or package of a monorepo, a module, or a chunk of one large codebase; `units.ts`), a few at
 * a time, profiles what the unit already does, with file:line references: its features, screens,
 * endpoints, data, integrations and what it depends on. A roll-up then turns the units' features
 * into an as-is map of what is built. Refresh redoes only the units whose files changed, and new
 * ones; adding a source never re-reads the code. A repository with no real code yet skips it.
 */

const LANES = 4;
const FILES_HASHED = 6_000;
const PATHS_SHOWN = 200;
const SAMPLE_FILES = 14;
const SAMPLE_LINES = 80;
const SAMPLE_CHARS = 32_000;
/** Below this, the repository is a shell (a starter or an empty project): there's nothing to map. */
const REAL_CODE_FILES = 15;
const REAL_CODE_LINES = 600;
const ENTRY =
  /(route|router|controller|service|handler|page|screen|view|api|endpoint|resource|entity|model|schema|repository|client|gateway|index|main|app|program|startup)/i;
/** Files that don't count as code when judging whether there is any. */
const NOT_CODE = new Set([
  ".json",
  ".yaml",
  ".yml",
  ".md",
  ".txt",
  ".xml",
  ".properties",
  ".config",
]);

const Item = z.object({ name: someText(300), at: text(300).default("") });

const ProfileAnswer = z.object({
  purpose: text(1_000).default(""),
  features: upTo(Item, 40).default([]),
  screens: upTo(Item, 40).default([]),
  endpoints: upTo(Item, 60).default([]),
  entities: upTo(Item, 40).default([]),
  integrations: upTo(Item, 30).default([]),
  dependsOn: upTo(someText(200), 30).default([]),
  terms: upTo(someText(100), 40).default([]),
});

const RollUp = z.object({
  domains: upTo(
    z.object({
      name: someText(200),
      capabilities: upTo(
        z.object({
          name: someText(200),
          summary: text(1_000).default(""),
          units: upTo(someText(200), 20).default([]),
          at: upTo(someText(300), 10).default([]),
        }),
        80,
      ).default([]),
    }),
    40,
  ),
});

const SYSTEM = [
  "You map one part of a codebase for a product team, from its paths and a sample of its files.",
  "Answer with one JSON object and nothing else.",
].join(" ");

/** Whether the repository has real code, from a cheap count of its source files and lines. */
export function codeStatus(root: string): { sourceFiles: number; lines: number; real: boolean } {
  const hit = statusCache.get(root);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  let sourceFiles = 0;
  let lines = 0;
  walk(root, 10, (file, entry) => {
    if (!entry.isFile()) return true;
    const ext = extname(file).toLowerCase();
    if (!CODE_EXT.has(ext) || NOT_CODE.has(ext)) return true;
    sourceFiles++;
    if (lines < REAL_CODE_LINES) lines += readText(file, 50_000).split("\n").length;
    return sourceFiles < 2_000;
  });
  const value = {
    sourceFiles,
    lines,
    real: sourceFiles >= REAL_CODE_FILES || lines >= REAL_CODE_LINES,
  };
  // A repository with real code is counted again a minute later; a shell is cheap to count, so it
  // is counted every time and code added to it shows at once.
  if (value.real) statusCache.set(root, { at: Date.now(), value });
  return value;
}
const statusCache = new Map<string, { at: number; value: ReturnType<typeof codeStatus> }>();

/** A unit's files (relative to the repository) and a fingerprint of their names and sizes. */
function unitFiles(root: string, unit: string): { files: string[]; hash: string } {
  const files: string[] = [];
  const hash = createHash("sha256");
  walk(join(root, unit), 10, (file, entry) => {
    if (!entry.isFile()) return true;
    const rel = relative(root, file).split(sep).join("/");
    files.push(rel);
    try {
      hash.update(`${rel}:${statSync(file).size}\n`);
    } catch {
      hash.update(`${rel}\n`);
    }
    return files.length < FILES_HASHED;
  });
  return { files, hash: hash.digest("hex").slice(0, 16) };
}

function profilePrompt(root: string, unit: string, files: string[]): string {
  const code = files.filter((f) => CODE_EXT.has(extname(f).toLowerCase()));
  const sample = code.filter((f) => ENTRY.test(basename(f))).slice(0, SAMPLE_FILES);
  let chars = 0;
  const excerpts: string[] = [];
  for (const f of sample) {
    const head = readText(join(root, f), 30_000)
      .split("\n")
      .slice(0, SAMPLE_LINES)
      .map((l, i) => `${i + 1}: ${l.slice(0, 200)}`)
      .join("\n");
    if (chars + head.length > SAMPLE_CHARS) break;
    excerpts.push(`### ${f}\n${head}`);
    chars += head.length;
  }
  const readme = ["README.md", "readme.md", "README"]
    .map((n) => join(root, unit, n))
    .filter((p) => existsSync(p))
    .map((p) => readText(p, 3_000))
    .find((t) => t);
  return [
    `Map the part of the codebase at "${unit === "." ? "the repository root" : unit}": what it already does.`,
    "",
    '- "purpose": two sentences on what it does, for its users or for other parts.',
    '- "features": what it already does for users, each {"name", "at": "path:line" where it is done}.',
    '- "screens": the screens or pages it shows, {"name", "at"}.',
    '- "endpoints": the APIs, routes, jobs or messages it serves or handles, {"name", "at"}.',
    '- "entities": the data it keeps (tables, entities, models), {"name", "at"}.',
    '- "integrations": outside systems it calls, {"name", "at"}.',
    '- "dependsOn": the other parts of the repository it uses (their folder names).',
    '- "terms": the business words it uses, in its own vocabulary.',
    'Only what the paths and files show; "at" from the numbered lines below, or a path alone. Leave a list empty rather than guess.',
    "",
    'Answer as {"purpose", "features": [], "screens": [], "endpoints": [], "entities": [], "integrations": [], "dependsOn": [], "terms": []}.',
    "",
    readme ? `## README\n${readme}\n` : "",
    `## Paths (${files.length} files${code.length > PATHS_SHOWN ? `, first ${PATHS_SHOWN} code files` : ""})`,
    code.slice(0, PATHS_SHOWN).join("\n") || files.slice(0, PATHS_SHOWN).join("\n"),
    "",
    "## A sample of its files (numbered lines)",
    excerpts.join("\n\n") || "None.",
  ].join("\n");
}

function rollUpPrompt(profiles: StudioAppProfile[]): string {
  return [
    "Roll the parts of this codebase up into an as-is map of what is already built: business domains, each with the capabilities the code already has, across parts.",
    '- A capability is something the product does for its users (named in the product\'s own words, such as "Export a report"). Merge the same capability found in several parts.',
    '- For each: "summary" (one sentence), "units" (the parts that do it), "at" (up to 5 path:line references from the parts).',
    "Only what the parts below show.",
    "",
    'Answer as {"domains": [{"name", "capabilities": [{"name", "summary", "units": [], "at": []}]}]}.',
    "",
    ...profiles.map((p) =>
      [
        `## ${p.module}: ${p.purpose}`,
        ...p.features.map((f) => `- feature: ${f.name}${f.at ? ` (${f.at})` : ""}`),
        ...p.screens.slice(0, 15).map((f) => `- screen: ${f.name}${f.at ? ` (${f.at})` : ""}`),
        ...p.endpoints.slice(0, 15).map((f) => `- endpoint: ${f.name}${f.at ? ` (${f.at})` : ""}`),
      ].join("\n"),
    ),
  ].join("\n");
}

/** The code's evidence from the profiles: each feature, screen and endpoint, with where. */
function evidenceOf(p: StudioAppProfile, at: string): StudioEvidence[] {
  const name = p.module === "." ? "The codebase" : p.module;
  const items = [
    ...(p.purpose ? [{ claim: `${name}: ${p.purpose}`, at: p.module }] : []),
    ...p.features.map((f) => ({ claim: `${name} does: ${f.name}`, at: f.at || p.module })),
    ...p.screens
      .slice(0, 15)
      .map((f) => ({ claim: `${name} shows the screen ${f.name}`, at: f.at || p.module })),
    ...p.endpoints
      .slice(0, 15)
      .map((f) => ({ claim: `${name} handles ${f.name}`, at: f.at || p.module })),
  ];
  return items.map((x, i) => ({
    id: `app:${p.module}:${i}`,
    sourceId: STUDIO_CODE_SOURCE,
    location: x.at,
    claim: x.claim.slice(0, 1_000),
    kind: "code" as const,
    capabilityId: null,
    at,
  }));
}

export class StudioCodebaseWork {
  constructor(private readonly studio: StudioService) {}

  /** Map the codebase in the background (only changed and new units); 409 while it runs. */
  index(projectId: string): StudioView {
    if (this.studio.isRunning(projectId, "codebase")) {
      throw conflict("The codebase is already being mapped", "studio_codebase_running");
    }
    const at = this.at();
    this.studio.update(projectId, (d) => ({
      ...d,
      codebase: {
        status: "indexing",
        how: d.codebase?.how ?? "",
        units: d.codebase?.units ?? 0,
        reused: 0,
        refreshed: 0,
        step: "Finding the units of the repository",
        error: null,
        usage: STUDIO_NO_USAGE,
        startedAt: at,
        finishedAt: null,
        asIs: d.codebase?.asIs ?? [],
      },
    }));
    this.studio.runInBackground(projectId, "codebase", async () => {
      try {
        await this.run(projectId);
      } catch (error) {
        this.patch(projectId, {
          status: "failed",
          error: String(error),
          step: null,
          finishedAt: this.at(),
        });
      }
    });
    return this.studio.view(projectId);
  }

  private async run(projectId: string): Promise<void> {
    const root = this.studio.deps.project(projectId).path;
    const { units, how } = detectUnits(root);
    const known = new Map(this.studio.doc(projectId).appProfiles.map((p) => [p.module, p]));
    const work = units.map((unit) => ({ unit, ...unitFiles(root, unit) }));
    const todo = work.filter((w) => {
      const was = known.get(w.unit);
      return !(was?.status === "done" && was.hash === w.hash);
    });
    const reused = work.length - todo.length;
    // Units no longer in the repository drop out; the rest keep their profile until redone.
    this.studio.update(projectId, (d) => ({
      ...d,
      appProfiles: work.map(
        (w) =>
          d.appProfiles.find((p) => p.module === w.unit) ?? {
            module: w.unit,
            status: "profiling" as const,
            hash: null,
            purpose: "",
            features: [],
            screens: [],
            endpoints: [],
            entities: [],
            integrations: [],
            dependsOn: [],
            terms: [],
            files: w.files.length,
            usage: null,
            error: null,
            at: this.at(),
          },
      ),
    }));
    let done = 0;
    const say = () =>
      this.patch(projectId, {
        how,
        units: units.length,
        reused,
        refreshed: done,
        step: `Mapping ${todo.length} of ${units.length} ${units.length === 1 ? "unit" : "units"} (${how}); ${reused} unchanged and reused; ${done} of ${todo.length} done`,
      });
    say();
    await eachLimited(todo, LANES, async (w) => {
      this.setProfile(projectId, w.unit, { status: "profiling", error: null, at: this.at() });
      let usage: StudioUsage | null = null;
      const asked = await askJson(
        this.studio,
        projectId,
        "studio.codebase",
        SYSTEM,
        profilePrompt(root, w.unit, w.files),
        ProfileAnswer,
        {
          onUsage: (u) => {
            usage = usage ? addStudioUsage(usage, u) : u;
            this.addUsage(projectId, u);
          },
        },
      );
      this.setProfile(
        projectId,
        w.unit,
        asked.ok
          ? {
              status: "done",
              hash: w.hash,
              ...asked.data,
              files: w.files.length,
              usage,
              error: null,
              at: this.at(),
            }
          : { status: "failed", usage, error: asked.error, at: this.at() },
      );
      done++;
      say();
    });
    // The roll-up: what is built, as domains and capabilities across the units.
    const profiles = this.studio.doc(projectId).appProfiles.filter((p) => p.status === "done");
    let asIs = this.studio.doc(projectId).codebase?.asIs ?? [];
    if (profiles.length > 0 && (todo.length > 0 || asIs.length === 0)) {
      this.patch(projectId, { step: "Rolling the units up into a map of what is built" });
      const rolled = await askJson(
        this.studio,
        projectId,
        "studio.codebase.map",
        SYSTEM,
        rollUpPrompt(profiles),
        RollUp,
        { onUsage: (u) => this.addUsage(projectId, u) },
      );
      if (rolled.ok) asIs = rolled.data.domains;
    }
    const at = this.at();
    const failed = this.studio
      .doc(projectId)
      .appProfiles.filter((p) => p.status === "failed").length;
    this.studio.update(projectId, (d) => {
      const tags = new Map(d.evidence.map((e) => [e.id, e.capabilityId]));
      const fromProfiles = d.appProfiles
        .filter((p) => p.status === "done")
        .flatMap((p) => evidenceOf(p, at))
        .map((e) => ({ ...e, capabilityId: tags.get(e.id) ?? null }));
      return {
        ...d,
        evidence: [...d.evidence.filter((e) => !e.id.startsWith("app:")), ...fromProfiles],
        codeEvidence: { status: "done", hash: null, count: fromProfiles.length, error: null, at },
        codebase: d.codebase
          ? {
              ...d.codebase,
              status: profiles.length > 0 ? "done" : "failed",
              step: null,
              asIs,
              error:
                profiles.length === 0
                  ? "No unit could be mapped. Check the agent in Settings, Agents, and try again."
                  : failed > 0
                    ? `${failed} ${failed === 1 ? "unit" : "units"} couldn't be mapped; Refresh tries them again.`
                    : null,
              finishedAt: at,
            }
          : d.codebase,
      };
    });
  }

  private addUsage(projectId: string, u: StudioUsage) {
    this.studio.update(projectId, (d) =>
      d.codebase
        ? { ...d, codebase: { ...d.codebase, usage: addStudioUsage(d.codebase.usage, u) } }
        : d,
    );
  }

  private patch(projectId: string, fields: Partial<StudioCodebase>) {
    this.studio.update(projectId, (d) =>
      d.codebase ? { ...d, codebase: { ...d.codebase, ...fields } } : d,
    );
  }

  private setProfile(projectId: string, unit: string, fields: Partial<StudioAppProfile>) {
    this.studio.update(projectId, (d) => ({
      ...d,
      appProfiles: d.appProfiles.map((p) => (p.module === unit ? { ...p, ...fields } : p)),
    }));
  }

  private at(): string {
    return this.studio.now().toISOString();
  }
}

/** A codebase map left running by a server that stopped reads as failed, its units too. */
export function settleCodebase(doc: StudioDoc, running: boolean, why: string): StudioDoc {
  if (running || doc.codebase?.status !== "indexing") return doc;
  return {
    ...doc,
    codebase: { ...doc.codebase, status: "failed", step: null, error: why },
    appProfiles: doc.appProfiles.map((p) =>
      p.status === "profiling" ? { ...p, status: "failed" as const, error: why } : p,
    ),
  };
}
