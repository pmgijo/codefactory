import { createHash } from "node:crypto";
import {
  DIFF_FINDING_TEXT_MAX,
  DIFF_FINDINGS_MAX,
  type DiffRule,
  type DiffRuleFinding,
} from "@codefactory/contracts";
import { isNonCodeFile } from "./policy";
import { isTestFile } from "./test-files";

/**
 * The diff rules (§10.1, Gates on the pull request). A linter judges the code; these read what
 * the pull request itself changed, for the shortcuts that make a gate pass without the code
 * being right: a new suppression, a test switched off, a weakened gate config, a placeholder.
 * Pure: the caller reads the patches from GitHub and records what comes back.
 */

/** One changed file of a pull request, as GitHub lists it. */
export interface DiffFile {
  path: string;
  /** A renamed file's path before the pull request. */
  previousPath?: string;
  /** GitHub's status: `added`, `removed`, `modified`, `renamed`, ... */
  status: string;
  /** Its unified patch (hunks only); null when GitHub sent none. */
  patch: string | null;
  /** Added plus deleted lines; 0 for a pure rename or an empty file. Absent: unknown. */
  changes?: number;
}

export interface DiffRulesOutcome {
  findings: DiffRuleFinding[];
  /** Files with changes GitHub sent no patch for (binary, very large): not read. */
  unchecked: string[];
  /** The file list was cut short, or there were more findings than are kept. */
  partial: boolean;
}

const SUPPRESSION =
  /eslint-disable|oxlint-disable|biome-ignore|@ts-ignore|@ts-expect-error|@ts-nocheck/;

/** `it.skip(`, `describe.only(`, `test.todo(`: a test call chain ending in skip, only or todo. */
const TEST_OFF_CHAIN =
  /\b(?:describe|it|test|context|suite|specify)(?:\.\w+)*\.(?:skip|only|todo)\b/;
const TEST_OFF_X = /\b(?:xit|xdescribe|xtest|xcontext)\s*\(/;

const PLACEHOLDER =
  /\bnot\s+(?:yet\s+)?implemented\b|\bTODO:?\s*implement|\bFIXME:?\s*implement|\bunimplemented!\s*\(|\btodo!\s*\(/i;

/** Lint, TypeScript and test-runner config files, by file name at any depth. */
const GATE_CONFIG =
  /^(?:\.eslintrc(?:\.[\w.]+)?|\.eslintignore|eslint\.config\.[cm]?[jt]s|biome\.jsonc?|\.?oxlint(?:rc)?\.jsonc?|[tj]sconfig(?:\.[\w.-]+)?\.json|(?:vitest|jest|playwright|cypress|karma|wdio)\.(?:config|conf|workspace)\.(?:[cm]?[jt]sx?|json)|\.mocharc(?:\.\w+)?)$/i;

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function isGateConfigFile(path: string): boolean {
  return GATE_CONFIG.test(path.slice(path.lastIndexOf("/") + 1));
}

/** The lines a patch adds, each with its line number in the file at the head. */
export function addedLines(patch: string): Array<{ line: number; text: string }> {
  const out: Array<{ line: number; text: string }> = [];
  let at: number | null = null;
  for (const raw of patch.split("\n")) {
    const hunk = HUNK.exec(raw);
    if (hunk) {
      at = Number(hunk[3]);
      continue;
    }
    // Anything before the first hunk is a file header, not content.
    if (at === null || raw.startsWith("\\")) continue;
    if (raw.startsWith("+")) out.push({ line: at++, text: raw.slice(1) });
    else if (!raw.startsWith("-")) at++;
  }
  return out;
}

/** A patch as its change alone: where the hunks sit doesn't count. */
function patchBody(patch: string | null): string {
  return patch === null ? "" : patch.replace(/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@.*$/gm, "@@");
}

const short = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 20);

/**
 * What identifies one exact finding: its rule, its file and its text, and which one it is among
 * identical lines of the file (`nth`, from 1). A line number isn't part of it, so the finding is
 * the same after commits elsewhere in the file; any change to the line itself, or one more line
 * like it, is another finding.
 */
export function diffFindingKey(rule: DiffRule, path: string, text: string, nth = 1): string {
  return `${rule}:${short(JSON.stringify([path, text, nth]))}`;
}

function cut(text: string): string {
  const line = text.trim();
  return line.length <= DIFF_FINDING_TEXT_MAX ? line : line.slice(0, DIFF_FINDING_TEXT_MAX);
}

/** The rule an added line breaks, if any, given the file it is in. */
function lineRule(path: string, text: string): DiffRule | null {
  if (SUPPRESSION.test(text)) return "suppression";
  const test = isTestFile(path);
  if (test && (TEST_OFF_CHAIN.test(text) || TEST_OFF_X.test(text))) return "tests_off";
  // Prose and config may well say "not implemented"; only code promises behaviour.
  if (!test && !isNonCodeFile(path) && PLACEHOLDER.test(text)) return "placeholder";
  return null;
}

/** A finding about the file as a whole, if any: a changed gate config, a deleted test file. */
function fileFinding(file: DiffFile): { rule: DiffRule; text: string; basis: string } | null {
  if (isGateConfigFile(file.path) || (file.previousPath && isGateConfigFile(file.previousPath))) {
    // The change itself is part of what identifies it: another edit is another finding.
    return {
      rule: "gate_config",
      text: `Gate config file ${file.status}`,
      basis: `${file.status}:${short(patchBody(file.patch))}`,
    };
  }
  if (file.status === "removed" && isTestFile(file.path)) {
    return { rule: "tests_off", text: "Test file deleted", basis: "removed" };
  }
  return null;
}

/**
 * What the rules find in a pull request's files. `complete` is false when GitHub cut the file
 * list short. With `expected` (a revert: the exact reverse of the merge it reverts,
 * `reversePatches`), only what differs from it is read: lines it doesn't add, and whole-file
 * changes it doesn't make.
 */
export function diffRules(
  files: readonly DiffFile[],
  opts: { complete: boolean; expected?: readonly DiffFile[] },
): DiffRulesOutcome {
  const expected = new Map((opts.expected ?? []).map((f) => [f.path, f]));
  const findings: DiffRuleFinding[] = [];
  const unchecked: string[] = [];
  let over = false;
  const add = (finding: DiffRuleFinding) => {
    if (findings.length < DIFF_FINDINGS_MAX) findings.push(finding);
    else over = true;
  };
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const restores = expected.get(file.path);
    const whole = fileFinding(file);
    const sameWhole =
      restores?.status === file.status && patchBody(restores.patch) === patchBody(file.patch);
    if (whole && !sameWhole) {
      const key = diffFindingKey(whole.rule, file.path, whole.basis);
      add({ key, rule: whole.rule, path: file.path, line: null, text: whole.text });
    }
    if (file.patch === null) {
      if (file.status !== "removed" && file.changes !== 0) unchecked.push(file.path);
      continue;
    }
    // Lines the exact reverse adds too were reviewed before: each is taken off once.
    const restored = new Map<string, number>();
    for (const l of restores?.patch ? addedLines(restores.patch) : []) {
      restored.set(l.text, (restored.get(l.text) ?? 0) + 1);
    }
    const seen = new Map<string, number>();
    for (const { line, text } of addedLines(file.patch)) {
      const left = restored.get(text) ?? 0;
      if (left > 0) {
        restored.set(text, left - 1);
        continue;
      }
      const rule = lineRule(file.path, text);
      if (!rule) continue;
      const shown = cut(text);
      const nth = (seen.get(`${rule}\0${shown}`) ?? 0) + 1;
      seen.set(`${rule}\0${shown}`, nth);
      const key = diffFindingKey(rule, file.path, shown, nth);
      add({ key, rule, path: file.path, line, text: shown });
    }
  }
  return { findings, unchecked, partial: !opts.complete || over };
}

function reversePatch(patch: string): string {
  return patch
    .split("\n")
    .map((raw) => {
      const hunk = HUNK.exec(raw);
      if (hunk) {
        const range = (start?: string, count?: string) => (count ? `${start},${count}` : start);
        const rest = raw.slice(hunk[0].length);
        return `@@ -${range(hunk[3], hunk[4])} +${range(hunk[1], hunk[2])} @@${rest}`;
      }
      if (raw.startsWith("+")) return `-${raw.slice(1)}`;
      if (raw.startsWith("-")) return `+${raw.slice(1)}`;
      return raw;
    })
    .join("\n");
}

/** The exact reverse of a change: what a revert of it changes, file for file. */
export function reversePatches(files: readonly DiffFile[]): DiffFile[] {
  return files.map((f) => ({
    path: f.status === "renamed" && f.previousPath ? f.previousPath : f.path,
    ...(f.status === "renamed" && f.previousPath ? { previousPath: f.path } : {}),
    status: f.status === "added" ? "removed" : f.status === "removed" ? "added" : f.status,
    patch: f.patch === null ? null : reversePatch(f.patch),
    ...(f.changes !== undefined ? { changes: f.changes } : {}),
  }));
}
