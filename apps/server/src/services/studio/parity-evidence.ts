import { existsSync, statSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";
import { isTestPath, type StudioParityItem } from "@codefactory/contracts";

/**
 * Whether a compare point rests on real evidence. A verdict needs a real file on each side it
 * speaks of: not a folder, not a test, and on the old side not a config file standing in for the
 * code that does the work (seed data the app loads does count). A missing point counts only once the whole new app was searched for
 * it, and one only in the new app only once the whole old app was. Otherwise the point is Unsure:
 * neither a gap nor a match. Worked out from files on disk, with no agent asked.
 */

const CONFIG = /\.(properties|ya?ml|ini|env|conf|cfg|toml|json)$/i;
const SEED =
  /(^|\/)(seeds?|seeders?|seed-?data|reference-?data)(\/|$)|(^|\/)[^/]*[._-]seeds?[._-][^/]*$|(^|\/)seeds?[._-][^/]*$|\.seed\.[a-z]+$/i;

/**
 * Seed data the app loads (statuses, types, reference values, default settings): what it holds is
 * behaviour the person sees, so it counts as evidence, whatever its format. Not a test's fixtures.
 */
export const isSeedPath = (path: string) => SEED.test(path) && !isTestPath(path);

/** Seed data of the new app that stands as evidence, as a compare's searches read it. */
export const NEW_DATA = SEED;

/** A config file: settings, not the code that does the work. Seed data is not config. */
export const isConfigPath = (path: string) => CONFIG.test(path) && !isSeedPath(path);

/** A path that can stand as proof of behaviour: code or seed data, not config and not a test. */
export const isProofPath = (path: string) =>
  isSeedPath(path) || (!isConfigPath(path) && !isTestPath(path));

export const UNSURE = {
  config: "The old app's side rests on a config file, not code that does the work.",
  noNew: "No file in the new app shows it.",
  noOld: "No file in the old app shows it.",
  newNotSearched:
    "The whole new app wasn't searched for it yet: Compare again searches every app for it.",
  oldNotSearched:
    "The whole old app wasn't searched for it yet: Compare again searches the old app for it.",
};

/** A file (not a folder) inside `root`, and not a test. */
function realFile(root: string, path: string | undefined): boolean {
  if (!path || isAbsolute(path)) return false;
  const rel = normalize(path).replace(/^\.\//, "");
  if (rel.startsWith("..") || !isProofPath(rel)) return false;
  try {
    const abs = join(root, rel);
    return existsSync(abs) && statSync(abs).isFile();
  } catch {
    return false;
  }
}

/** Why the point is unsure, or null when its evidence holds. Calls are checked on their own. */
export function unsureOf(
  i: StudioParityItem,
  roots: { current: string; legacy: string },
): string | null {
  if (i.contractId) return null;
  if (i.result !== "only-new" && i.legacy && isConfigPath(i.legacy.path)) return UNSURE.config;
  const oldOk = realFile(roots.legacy, i.legacy?.path);
  const newOk = realFile(roots.current, i.current?.path);
  switch (i.result) {
    case "matches":
    case "different":
      return !newOk ? UNSURE.noNew : !oldOk ? UNSURE.noOld : null;
    case "missing":
      return !oldOk ? UNSURE.noOld : !i.wide ? UNSURE.newNotSearched : null;
    case "only-new":
      return !newOk ? UNSURE.noNew : !i.wide ? UNSURE.oldNotSearched : null;
  }
}

/** The points with their evidence checked again. */
export function withEvidence(
  items: StudioParityItem[],
  roots: { current: string; legacy: string },
): StudioParityItem[] {
  return items.map((i) => {
    const unsure = unsureOf(i, roots);
    return unsure === i.unsure ? i : { ...i, unsure };
  });
}
