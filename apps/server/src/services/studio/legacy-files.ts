import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { StudioLegacyModule } from "@codefactory/contracts";
import { replaceFileSync } from "../../replace-file";
import { badRequest } from "../errors";
import { isTestFile } from "./inventory";
import { insideProject, SKIP_DIRS, walk } from "./material";

/**
 * The old app's code as a scan reads it (its modules, and one module's files), and the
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
  ".prisma",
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

/** Documents and data a legacy scan leaves out; its configuration (XML, properties) is read. */
const NOT_LEGACY = /\.(json|ya?ml|md|txt)$/i;

/** A mock, stub or fake of the old app's own code: no product code, so a scan never reads it. */
export const MOCK_FILE =
  /(^|\/)(mock|mocks|stub|stubs|fake|fakes)[-_.][^/]*$|(^|\/)[^/]*[-_.](mock|mocks|stub|fake)\.[a-z]+$|(^|\/)(Mock|Fake|Stub)[A-Z][A-Za-z0-9]*\.[a-z]+$/;

/** The old app's code files, relative to its folder: all of them, or one module's. */
export function legacyCodeFiles(root: string, module = "."): string[] {
  const abs = resolve(root, module);
  const real = existsSync(abs) ? realpathSync(abs) : "";
  if (!real || (real !== root && !real.startsWith(root + sep))) {
    throw badRequest(`${module} isn't a module of the legacy folder`, "studio_legacy_module");
  }
  const files: string[] = [];
  walk(real, 24, (file, entry) => {
    if (!entry.isFile()) return true;
    const rel = relative(root, file).split(sep).join("/");
    const ext = extname(file).toLowerCase();
    if (CODE_EXT.has(ext) && !NOT_LEGACY.test(rel) && !isTestFile(rel) && !MOCK_FILE.test(rel))
      files.push(rel);
    return true;
  });
  return files;
}

/**
 * A module's short code for ids: its last folder name, letters and digits, upper-case, with a
 * number when another module has it, so no two rules ever share an id.
 */
export function moduleCodeName(module: string, taken: string[] = []): string {
  const last = module.split("/").filter(Boolean).at(-1) ?? module;
  const base =
    last
      .replace(/[^A-Za-z0-9]/g, "")
      .toUpperCase()
      .slice(0, 12) || "MOD";
  for (let n = 1; ; n++) {
    const code = n === 1 ? base : `${base}${n}`;
    if (!taken.includes(code)) return code;
  }
}

const fileName = (module: string) =>
  `${
    module
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase() || "module"
  }.json`;

/** The inventory as last read, kept while none of its files changed (names, sizes, times). */
const inventoryCache = new Map<string, { signature: string; modules: StudioLegacyModule[] }>();

/**
 * Every module's inventory in the project; a file that can't be read is skipped. Parsed once and
 * kept until a file changes, since every view of Studio reads it and a large old app's files are
 * big. Callers treat the result as read-only.
 */
export function readInventory(projectRoot: string): StudioLegacyModule[] {
  return readInventoryVersioned(projectRoot).modules;
}

/** The inventory with the version of its files, which changes whenever one of them does. */
export function readInventoryVersioned(projectRoot: string): {
  version: string;
  modules: StudioLegacyModule[];
} {
  const dir = join(projectRoot, LEGACY_DIR);
  if (!existsSync(dir)) return { version: "", modules: [] };
  const names = readdirSync(dir)
    .filter((n) => n.endsWith(".json"))
    .sort();
  const signature = names
    .map((n) => {
      try {
        const s = statSync(join(dir, n));
        return `${n}:${s.size}:${s.mtimeMs}`;
      } catch {
        return n;
      }
    })
    .join("|");
  const version = createHash("sha1").update(signature).digest("hex").slice(0, 16);
  const hit = inventoryCache.get(dir);
  if (hit && hit.signature === signature) return { version, modules: hit.modules };
  const out: StudioLegacyModule[] = [];
  for (const name of names) {
    try {
      const parsed = StudioLegacyModule.safeParse(
        JSON.parse(readFileSync(join(dir, name), "utf8")),
      );
      if (parsed.success) out.push(parsed.data);
    } catch {
      // A hand-edited file that no longer parses is left alone.
    }
  }
  inventoryCache.set(dir, { signature, modules: out });
  return { version, modules: out };
}

/** Write a module's inventory, atomically, as reviewable JSON. */
export function writeModule(projectRoot: string, mod: StudioLegacyModule): void {
  const dir = join(projectRoot, LEGACY_DIR);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, fileName(mod.module));
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(mod, null, 2)}\n`);
  replaceFileSync(tmp, file);
}
