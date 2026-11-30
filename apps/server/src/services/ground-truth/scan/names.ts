import type { FactLanguage, FactPackageManager, ToolRole } from "@codefactory/contracts";

/**
 * The files the ground-truth scan reads (§12.8), by name. The scan lists folders down to
 * `MAX_DEPTH` and keeps only files with these names: it never reads a source file.
 */

/** Folder levels below the root the scan lists. */
export const MAX_DEPTH = 4;

/** Folders never entered: dependencies, build output, caches. Dot-folders are skipped too. */
export const SKIP_DIRS = new Set([
  "node_modules",
  "vendor",
  "dist",
  "build",
  "out",
  "target",
  "coverage",
  "bin",
  "obj",
  "__pycache__",
  "venv",
  "site-packages",
  "bower_components",
  "Pods",
]);

/** Dot-folders the scan does enter: CI. */
export const DOT_DIRS = new Set([".github"]);

/** Folder names that hold tests: recorded where the listing finds them. */
export const TEST_DIRS = new Set(["test", "tests", "__tests__", "spec", "e2e", "integration"]);

/** Lockfiles and manifests, with the package manager each stands for. */
export const LOCKFILES: Record<string, FactPackageManager> = {
  "pnpm-lock.yaml": "pnpm",
  "package-lock.json": "npm",
  "yarn.lock": "yarn",
  "bun.lock": "bun",
  "bun.lockb": "bun",
  "poetry.lock": "poetry",
  "uv.lock": "uv",
  "requirements.txt": "pip",
  "Pipfile.lock": "pip",
  "go.mod": "go",
  "Cargo.lock": "cargo",
  "pom.xml": "maven",
  "build.gradle": "gradle",
  "build.gradle.kts": "gradle",
  "Gemfile.lock": "bundler",
  "composer.lock": "composer",
  "packages.lock.json": "nuget",
};

/** Manifests that say a language is used. */
export const LANGUAGE_FILES: Array<[RegExp, FactLanguage]> = [
  [/^tsconfig(\..+)?\.json$/, "typescript"],
  [/^package\.json$/, "javascript"],
  [/^(pyproject\.toml|requirements\.txt|Pipfile|setup\.cfg)$/, "python"],
  [/^go\.mod$/, "go"],
  [/^Cargo\.toml$/, "rust"],
  [/^(pom\.xml|build\.gradle)$/, "java"],
  [/^build\.gradle\.kts$/, "kotlin"],
  [/^Gemfile$/, "ruby"],
  [/^composer\.json$/, "php"],
  [/\.(csproj|fsproj|sln)$/, "dotnet"],
];

/** Tool config files, with the tool and the role each gives it. */
export const CONFIG_FILES: Array<[RegExp, string, ToolRole]> = [
  [/^biome\.jsonc?$/, "@biomejs/biome", "lint"],
  [/^(\.eslintrc(\.(js|cjs|json|ya?ml))?|eslint\.config\.(js|mjs|cjs|ts|mts))$/, "eslint", "lint"],
  [/^\.?oxlintrc\.json$/, "oxlint", "lint"],
  [/^(\.prettierrc(\.(js|cjs|json|ya?ml))?|prettier\.config\.(js|mjs|cjs))$/, "prettier", "format"],
  [/^tsconfig\.json$/, "typescript", "types"],
  [/^vitest\.(config|workspace)\.(ts|mts|js|mjs)$/, "vitest", "tests"],
  [/^jest\.config\.(ts|js|mjs|cjs|json)$/, "jest", "tests"],
  [/^playwright\.config\.(ts|js|mjs)$/, "@playwright/test", "tests"],
  [/^cypress\.config\.(ts|js|mjs)$/, "cypress", "tests"],
  [/^knip\.jsonc?$/, "knip", "unused"],
  [/^\.jscpd\.json$/, "jscpd", "duplicates"],
  [/^\.?ruff\.toml$/, "ruff", "lint"],
  [/^pytest\.ini$/, "pytest", "tests"],
  [/^mypy\.ini$/, "mypy", "types"],
  [/^\.golangci\.ya?ml$/, "golangci-lint", "lint"],
];

/** Dependencies that are tools, with their role. */
export const TOOL_DEPENDENCIES: Record<string, ToolRole> = {
  eslint: "lint",
  oxlint: "lint",
  "@biomejs/biome": "lint",
  "eslint-plugin-sonarjs": "lint",
  "eslint-plugin-security": "lint",
  "typescript-eslint": "lint",
  prettier: "format",
  typescript: "types",
  vitest: "tests",
  jest: "tests",
  mocha: "tests",
  ava: "tests",
  "@playwright/test": "tests",
  cypress: "tests",
  knip: "unused",
  jscpd: "duplicates",
};

/** `pyproject.toml` sections that name a tool. */
export const PYPROJECT_TOOLS: Array<[RegExp, string, ToolRole]> = [
  [/^\[tool\.ruff[\].]/m, "ruff", "lint"],
  [/^\[tool\.pytest[\].]/m, "pytest", "tests"],
  [/^\[tool\.mypy[\].]/m, "mypy", "types"],
  [/^\[tool\.black[\].]/m, "black", "format"],
];

/** Other names the scan reads. */
export const OTHER_FILES = new Set([
  "package.json",
  "pnpm-workspace.yaml",
  ".yarnrc.yml",
  "pyproject.toml",
]);

/** Whether the scan wants a file with this name (anywhere it lists). */
export function wanted(name: string): boolean {
  return (
    OTHER_FILES.has(name) ||
    name in LOCKFILES ||
    LANGUAGE_FILES.some(([re]) => re.test(name)) ||
    CONFIG_FILES.some(([re]) => re.test(name))
  );
}

/** Whether `path` is a GitHub Actions workflow. */
export function isWorkflow(path: string): boolean {
  return /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path);
}

/** Whether the listing enters a folder with this name. */
export function enters(name: string): boolean {
  if (SKIP_DIRS.has(name)) return false;
  return !name.startsWith(".") || DOT_DIRS.has(name);
}

/** Largest manifest or config the scan reads (256 KB). */
export const MAX_FILE_BYTES = 256 * 1024;
/** Largest lockfile read for the resolved TypeScript version (8 MB). */
export const MAX_LOCKFILE_BYTES = 8 * 1024 * 1024;
/** Most entries listed in one folder level before the scan stops going deeper. */
export const MAX_LEVEL_ENTRIES = 50_000;
export const MAX_PACKAGES = 200;
export const MAX_SCRIPTS = 400;
export const MAX_TOOL_CONFIGS = 100;
export const MAX_TEST_LOCATIONS = 50;
