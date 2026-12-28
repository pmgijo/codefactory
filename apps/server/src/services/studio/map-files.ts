import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type StudioDoc, StudioDomain, type StudioEpic } from "@codefactory/contracts";
import { slug } from "./ids";

/**
 * The accepted map in the repository: `.codefactory/studio/map/<domain>.json`, one file per
 * domain with its capabilities (target, state, gap, the person's word on "built"), epics, stories
 * and decisions. It goes where the code goes, so it follows the person between machines, can be
 * reviewed in a pull request, and survives clearing Studio's data. What belongs to one machine
 * (the factory item, an issue or a Jira key a story was handed as, the specialists' reviews) stays
 * in the local record. Written whenever the map changes; a file that differs from what was last
 * written (a pull brought it) is read in, and the local record follows it.
 */

/** Where the map lives, relative to the project folder. */
export const MAP_DIR = join(".codefactory", "studio", "map");

/** A domain as it is written: machine-local parts left out, its place in the map kept. */
function forRepo(d: StudioDomain, order: number) {
  return {
    order,
    ...d,
    capabilities: d.capabilities.map((c) => ({
      ...c,
      epics: c.epics.map((e) => ({
        ...e,
        jira: null,
        review: null,
        stories: e.stories.map((s) => ({ ...s, issue: null, jira: null, factoryItemId: null })),
      })),
    })),
  };
}

/** The map as the repository holds it, parsed again so defaults read the same both ways. */
function normal(domains: StudioDomain[]): StudioDomain[] {
  return domains.map((d, i) => {
    const { order: _order, ...rest } = forRepo(d, i);
    return StudioDomain.parse(rest);
  });
}

/** Fingerprint of a map's shared parts. */
export function mapHash(domains: StudioDomain[]): string {
  return createHash("sha1")
    .update(JSON.stringify(normal(domains)))
    .digest("hex")
    .slice(0, 32);
}

/** Write the map, one file per domain, and remove files of domains no longer on it. */
export function writeMap(projectPath: string, domains: StudioDomain[]): void {
  const dir = join(projectPath, MAP_DIR);
  if (!existsSync(projectPath)) return;
  if (domains.length === 0 && !existsSync(dir)) return;
  mkdirSync(dir, { recursive: true });
  const names = new Set<string>();
  domains.forEach((d, i) => {
    let name = `${slug(d.name)}.json`;
    for (let n = 2; names.has(name); n++) name = `${slug(d.name)}-${n}.json`;
    names.add(name);
    const file = join(dir, name);
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(forRepo(d, i), null, 2)}\n`);
    renameSync(tmp, file);
  });
  for (const f of readdirSync(dir))
    if (f.endsWith(".json") && !names.has(f)) rmSync(join(dir, f), { force: true });
}

/** The map files' names, sizes and times: they changed when this changed. */
function signature(dir: string): string {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => {
      const s = statSync(join(dir, f));
      return `${f}:${s.size}:${s.mtimeMs}`;
    })
    .join("|");
}

const cache = new Map<string, { sig: string; read: { domains: StudioDomain[]; hash: string } }>();

/** The map in the repository, or null when there is none. A file that doesn't parse is skipped. */
export function readMap(projectPath: string): { domains: StudioDomain[]; hash: string } | null {
  const dir = join(projectPath, MAP_DIR);
  if (!existsSync(dir)) return null;
  try {
    const sig = signature(dir);
    const hit = cache.get(dir);
    if (hit?.sig === sig) return hit.read;
    const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
    const read = files
      .map((f) => {
        try {
          const raw = JSON.parse(readFileSync(join(dir, f), "utf8")) as { order?: unknown };
          const parsed = StudioDomain.safeParse(raw);
          return parsed.success
            ? { order: typeof raw.order === "number" ? raw.order : 1e6, domain: parsed.data }
            : null;
        } catch {
          return null;
        }
      })
      .filter((x) => x !== null)
      .sort((a, b) => a.order - b.order)
      .map((x) => x.domain);
    if (read.length === 0) return null;
    const out = { domains: read, hash: mapHash(read) };
    cache.set(dir, { sig, read: out });
    return out;
  } catch {
    return null;
  }
}

/** The repository's map with this machine's parts of it put back, by id. */
function withLocal(repo: StudioDomain[], local: StudioDomain[]): StudioDomain[] {
  const epics = new Map<string, StudioEpic>(
    local.flatMap((d) => d.capabilities.flatMap((c) => c.epics.map((e) => [e.id, e]))),
  );
  return repo.map((d) => ({
    ...d,
    capabilities: d.capabilities.map((c) => ({
      ...c,
      epics: c.epics.map((e) => {
        const was = epics.get(e.id);
        if (!was) return e;
        const stories = new Map(was.stories.map((s) => [s.id, s]));
        return {
          ...e,
          jira: was.jira,
          review: was.review,
          stories: e.stories.map((s) => {
            const mine = stories.get(s.id);
            return mine
              ? { ...s, issue: mine.issue, jira: mine.jira, factoryItemId: mine.factoryItemId }
              : s;
          }),
        };
      }),
    })),
  }));
}

/** The record with the repository's map read in, when it changed since this machine last saw it. */
export function adoptMap(doc: StudioDoc, projectPath: string | undefined, at: string): StudioDoc {
  if (!projectPath) return doc;
  const repo = readMap(projectPath);
  if (!repo || repo.hash === doc.mapSync?.hash) return doc;
  return {
    ...doc,
    domains: withLocal(repo.domains, doc.domains),
    mapSync: { hash: repo.hash, at },
  };
}

/** The record about to be saved, with its map written to the repository when it changed. */
export function syncMap(doc: StudioDoc, projectPath: string | undefined, at: string): StudioDoc {
  if (!projectPath) return doc;
  const hash = mapHash(doc.domains);
  if (hash === doc.mapSync?.hash) return doc;
  if (doc.domains.length === 0 && !existsSync(join(projectPath, MAP_DIR))) return doc;
  try {
    writeMap(projectPath, doc.domains);
  } catch {
    // A read-only or missing folder keeps the map local; the next change tries again.
    return doc;
  }
  return existsSync(projectPath) ? { ...doc, mapSync: { hash, at } } : doc;
}
