import { z } from "zod";
import { inFocus, type StudioFocus } from "./studio-focus";
import type { StudioLegacyFeature } from "./studio-legacy";

/**
 * The agents' home check of old features matching left without a home: first whether each serves
 * the project's focus (a top-up project doesn't port settlement), then, for those that do, where
 * the new app already does it, found in the new app's saved read with the files as proof, or that
 * it doesn't yet. Everything it finds is a suggestion for the person to confirm.
 */

/** The focus as a key, so a feature set aside under one focus comes back under another. */
export function focusKey(focus: StudioFocus | null): string {
  if (!focus || focus.products.length === 0) return "";
  const norm = (xs: string[]) =>
    xs
      .map((x) => x.trim().toLowerCase())
      .sort()
      .join("|");
  return `${norm(focus.products)}/${norm(focus.journeys)}`.slice(0, 400);
}

const TEST_NAME = /\b(tests?|mocks?|fixtures?|stubs?|fakes?|test data|sample data)\b/i;
const TEST_PATH =
  /(^|\/)(__tests__|__mocks__|tests?|specs?|fixtures?|mocks?|testdata)(\/|$)|\.(test|spec|stories)\.[a-z]+$/i;

/** A path in tests, mocks or fixtures (or a test file of its own), which shows no behaviour. */
export const isTestPath = (path: string) =>
  TEST_PATH.test(path) || /(Test|Tests|IT)\.java$/.test(path);

/**
 * Whether an old "feature" is test code or mock data, such as test fixtures: named so, or found
 * only in test folders and files. It is no feature of the product, so it counts for no focus.
 */
export function isTestCode(f: Partial<Pick<StudioLegacyFeature, "name" | "code">>): boolean {
  if (f.name && TEST_NAME.test(f.name)) return true;
  const paths = (f.code ?? []).map((r) => r.path);
  return paths.length > 0 && paths.every((p) => TEST_PATH.test(p));
}

const TEST_MODULE =
  /(^|[/_.-])(tests?|specs?|e2e|mocks?|fixtures?|stubs?|fakes?|testing|testutils?|test-?utils?|test-?data|sample-?data)([/_.-]|$)/i;

/** A module of the old app that holds only tests, mocks or fixtures, by its folder's name. */
export const isTestModule = (module: string) => TEST_MODULE.test(module) || isTestPath(module);

/** A module that builds, ships or scripts the app rather than being it. */
export const CONFIG_MODULE =
  /(^|\/)(build|builds|deploy|deployment|infra|infrastructure|ci|docker|devops|scripts?|devtools|dev-?tools|dev-?scripts)(\/|$)/i;

/** A file that is a developer's script or build and deploy setup, not product code. */
export const NOT_PRODUCT_PATH =
  /(^|\/)(scripts?|devtools|dev-?tools|dev-?scripts|\.github|\.gitlab|\.circleci|docker|deploy|infra)\/|(^|\/)(Makefile|Dockerfile|Jenkinsfile|gulpfile\.[a-z]+|Gruntfile\.[a-z]+)$|\.(sh|bash|ps1|bat|cmd)$/i;

/**
 * Whether an old feature is no product feature: it lives in a test module or in one that builds or
 * scripts the app, is test code, or only developer scripts and build files show it. It is never
 * put on a capability, compared, traced or handed over. One rule for the server and the web.
 */
export function isNonProduct(
  module: string,
  f: Partial<Pick<StudioLegacyFeature, "name" | "code">>,
): boolean {
  if (isTestModule(module) || CONFIG_MODULE.test(module) || isTestCode(f)) return true;
  const paths = (f.code ?? []).map((r) => r.path);
  return paths.length > 0 && paths.every((p) => NOT_PRODUCT_PATH.test(p));
}

/**
 * Whether an old feature counts for the focus: its tags say so, the check didn't set it aside,
 * and it isn't test code.
 */
export function featureInFocus(
  f: Pick<StudioLegacyFeature, "scope" | "homeCheck"> &
    Partial<Pick<StudioLegacyFeature, "name" | "code">>,
  focus: StudioFocus | null,
): boolean {
  if (isTestCode(f)) return false;
  if (!inFocus(f.scope, focus)) return false;
  const h = f.homeCheck;
  return !(h && h.fit === "out" && !h.keep && h.focusKey === focusKey(focus) && h.focusKey !== "");
}

/** The home check's run: how far it is, like matching's. */
export const StudioHomeCheck = z.object({
  status: z.enum(["checking", "done", "failed"]),
  /** The match and focus it ran for; a new match or focus runs it again. */
  basis: z.string().max(500).default(""),
  step: z.string().nullable().default(null),
  done: z.int().nonnegative().default(0),
  total: z.int().nonnegative().default(0),
  /** What the last run found: set aside, given a home, confirmed missing. */
  outside: z.int().nonnegative().default(0),
  placed: z.int().nonnegative().default(0),
  missing: z.int().nonnegative().default(0),
  error: z.string().nullable().default(null),
  at: z.string().max(40),
});
export type StudioHomeCheck = z.infer<typeof StudioHomeCheck>;

/** Run the home check now on some features (all that need it when empty). */
export const RunStudioHomeCheckRequest = z.object({
  featureIds: z.array(z.string().min(1).max(60)).max(10_000).default([]),
});
export type RunStudioHomeCheckRequest = z.infer<typeof RunStudioHomeCheckRequest>;

/** Bring features the check set aside back into the focus. */
export const KeepInFocusRequest = z.object({
  featureIds: z.array(z.string().min(1).max(60)).min(1).max(10_000),
});
export type KeepInFocusRequest = z.infer<typeof KeepInFocusRequest>;
