import { covers, hashOfFiles, inFolders } from "./folders";

/**
 * What to read, for the whole codebase or one area of it. Code is kept in parts: a whole app, or
 * the folders of one app that an area needs. A part already read is used as it is while its
 * files haven't changed, whichever area asked for it, so no code is read twice; only files no
 * part covers become a new part.
 */

export interface Part {
  /** Its name: the app's folder, with the area's name when it is only some of the app. */
  module: string;
  /** Its folders; empty when it is the whole app. */
  folders: string[];
  /** Its code files, and their fingerprint. */
  files: string[];
  hash: string;
  /** Whether what was read of it still holds. */
  fresh: boolean;
}

export interface KnownPart {
  module: string;
  folders: string[];
  hash: string | null;
  done: boolean;
}

/**
 * Part of every fingerprint: raised when the lists read straight from the files change, so parts
 * read before are listed again. What agents said of unchanged code is saved, so that costs little.
 */
const LISTS = "lists-2:";

/** Whether a part covers a file: by its folders, or as the whole app it names. */
export const partCovers = (p: { module: string; folders: string[] }, file: string) =>
  p.folders.length > 0 ? inFolders(p.folders, file) : covers(p.module, file);

/** The app a file belongs to: the deepest unit that covers it. */
export function unitOf(units: string[], file: string): string {
  return (
    units.filter((u) => covers(u, file)).sort((a, b) => b.length - a.length)[0] ??
    // Loose files at the top are a part of their own, never a name for the whole repository.
    (file.includes("/") ? file.slice(0, file.indexOf("/")) : "*")
  );
}

/** Top folders beside a workspace's apps that hold no product code. */
const ASIDE =
  /^(scripts?|tools?|tooling|docs?|infra|deploy(ment)?|configs?|examples?|samples?|tests?|e2e|fixtures|migrations?|patches|vendor|public|assets)$/i;

/** The product's files: every app's, and any other top folder that isn't there to support them. */
export const productFiles = (files: string[], units: string[]) =>
  files.filter((f) => {
    if (units.some((u) => covers(u, f))) return true;
    return f.includes("/") && !ASIDE.test(f.slice(0, f.indexOf("/")));
  });

/**
 * The parts that make up `area` (or everything), each fresh or to be read. `files` are all the
 * readable code files of the side, `known` the parts read before.
 */
export function partsToRead(
  root: string,
  files: string[],
  units: string[],
  known: KnownPart[],
  area: { name: string; folders: string[] } | null,
): Part[] {
  const wanted = area ? files.filter((f) => inFolders(area.folders, f)) : files;
  const left = new Set(wanted);
  const out: Part[] = [];
  const add = (module: string, folders: string[], mine: string[]) => {
    const hash = `${LISTS}${hashOfFiles(root, mine)}`;
    const was = known.find((k) => k.module === module);
    const fresh = Boolean(was?.done && was.hash === hash);
    out.push({ module, folders, files: mine, hash, fresh });
  };
  // Parts read for an area first, so the whole apps read only what is left of them.
  const kept = [...known].sort((a, b) => b.folders.length - a.folders.length);
  const taken = new Set<string>();
  for (const k of kept) {
    if (!area && k.folders.length === 0) continue;
    if (area && k.folders.length === 0 && !k.done) continue;
    const mine = files.filter((f) => !taken.has(f) && partCovers(k, f));
    if (!mine.some((f) => left.has(f))) continue;
    for (const f of mine) {
      taken.add(f);
      left.delete(f);
    }
    add(k.module, k.folders, mine);
  }
  const rest = new Map<string, string[]>();
  for (const f of left) {
    const unit = unitOf(units, f);
    rest.set(unit, [...(rest.get(unit) ?? []), f]);
  }
  for (const [unit, mine] of rest) {
    const whole = !area || files.every((f) => !covers(unit, f) || left.has(f));
    if (whole) add(unit, [], mine);
    else if (area)
      add(
        nameFor(unit, area.name, out, known),
        area.folders.filter((d) => mine.some((f) => covers(d, f))),
        mine,
      );
  }
  return out;
}

/** `apps/web (Payments)`: a name no other part has. */
function nameFor(unit: string, area: string, out: Part[], known: KnownPart[]): string {
  const taken = new Set([...out, ...known].map((p) => p.module));
  const base = `${unit === "." ? "code" : unit} (${area})`.slice(0, 180);
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (!taken.has(name)) return name;
  }
}
