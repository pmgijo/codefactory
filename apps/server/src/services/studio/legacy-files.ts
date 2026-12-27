import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { StudioLegacyModule } from "@codefactory/contracts";
import { badRequest } from "../errors";
import { insideProject, readText, SKIP_DIRS, walk } from "./material";

/**
 * The legacy app's code as a scan reads it (its modules, and one module's code, capped), and the
 * inventory files in the project: `.codefactory/studio/legacy/<module>.json`, one per module.
 */

/** Where the inventory lives, relative to the project folder. */
export const LEGACY_DIR = join(".codefactory", "studio", "legacy");

/** Source files a module scan reads, by extension. */
export const CODE_EXT = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".java",
  ".kt",
  ".cs",
  ".vb",
  ".py",
  ".rb",
  ".go",
  ".php",
  ".scala",
  ".groovy",
  ".sql",
  ".pls",
  ".pks",
  ".pkb",
  ".cbl",
  ".cob",
  ".cpy",
  ".xml",
  ".json",
  ".yaml",
  ".yml",
  ".properties",
  ".config",
  ".md",
  ".txt",
  ".html",
  ".jsp",
  ".aspx",
  ".cshtml",
  ".vue",
  ".svelte",
  ".graphql",
  ".proto",
  ".wsdl",
  ".xsd",
]);
const FILE_MAX = 30_000;
const MODULE_FILES_MAX = 60;
const MODULE_TOTAL_MAX = 180_000;
/** Folders whose children are the modules (a monorepo's apps/ or packages/). */
const GROUPS = new Set(["apps", "packages", "modules", "services", "libs", "projects", "src"]);

/** The legacy folder: a path inside the project, or any folder on this computer. */
export function legacyRoot(projectRoot: string, path: string): string {
  const abs = isAbsolute(path) ? path : resolve(projectRoot, path);
  if (!existsSync(abs)) throw badRequest(`Nothing at ${path}`, "studio_source_missing");
  if (!statSync(abs).isDirectory())
    throw badRequest(`${path} is not a folder`, "studio_source_kind");
  return isAbsolute(path) ? realpathSync(abs) : insideProject(projectRoot, path);
}

const dirs = (abs: string) => {
  try {
    return readdirSync(abs, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !SKIP_DIRS.has(e.name))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
};

/** The modules of the legacy folder: its top folders, or the children of apps/, packages/… */
export function legacyModules(root: string): string[] {
  const out: string[] = [];
  for (const name of dirs(root)) {
    const children = GROUPS.has(name) ? dirs(join(root, name)) : [];
    if (children.length > 0) out.push(...children.map((c) => `${name}/${c}`));
    else out.push(name);
  }
  return out.slice(0, 500);
}

/** One module's code as text, each file headed by its path in the legacy folder; capped. */
export function moduleCode(
  root: string,
  module: string,
): { text: string; files: number; cut: boolean } {
  const abs = resolve(root, module);
  const real = existsSync(abs) ? realpathSync(abs) : "";
  if (!real || (real !== root && !real.startsWith(root + sep))) {
    throw badRequest(`${module} isn't a module of the legacy folder`, "studio_legacy_module");
  }
  const parts: string[] = [];
  let total = 0;
  let cut = false;
  walk(real, 8, (file, entry) => {
    if (!entry.isFile() || !CODE_EXT.has(extname(file).toLowerCase())) return true;
    if (parts.length >= MODULE_FILES_MAX || total >= MODULE_TOTAL_MAX) {
      cut = true;
      return false;
    }
    const text = readText(file, FILE_MAX);
    if (!text) return true;
    const numbered = text
      .split("\n")
      .map((l, i) => `${i + 1}: ${l}`)
      .join("\n");
    parts.push(`=== ${relative(root, file).split(sep).join("/")}\n${numbered}`);
    total += text.length;
    return true;
  });
  return { text: parts.join("\n\n"), files: parts.length, cut };
}

/** A module's short code for ids: its last folder name, letters and digits, upper-case. */
export function moduleCodeName(module: string): string {
  const last = module.split("/").filter(Boolean).at(-1) ?? module;
  return (
    last
      .replace(/[^A-Za-z0-9]/g, "")
      .toUpperCase()
      .slice(0, 12) || "MOD"
  );
}

const fileName = (module: string) =>
  `${
    module
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase() || "module"
  }.json`;

/** Every module's inventory in the project; a file that can't be read is skipped. */
export function readInventory(projectRoot: string): StudioLegacyModule[] {
  const dir = join(projectRoot, LEGACY_DIR);
  if (!existsSync(dir)) return [];
  const out: StudioLegacyModule[] = [];
  for (const name of readdirSync(dir)
    .filter((n) => n.endsWith(".json"))
    .sort()) {
    try {
      const parsed = StudioLegacyModule.safeParse(
        JSON.parse(readFileSync(join(dir, name), "utf8")),
      );
      if (parsed.success) out.push(parsed.data);
    } catch {
      // A hand-edited file that no longer parses is left alone.
    }
  }
  return out;
}

/** Write a module's inventory, atomically, as reviewable JSON. */
export function writeModule(projectRoot: string, mod: StudioLegacyModule): void {
  const dir = join(projectRoot, LEGACY_DIR);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, fileName(mod.module));
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(mod, null, 2)}\n`);
  renameSync(tmp, file);
}
