/**
 * Which files of a diff are expanded in the Changes tab (§13). Files start collapsed to a row,
 * except when the diff has only one file or a file carries review comments. **Expand all** /
 * **Collapse all** set every file, and a click on one file overrides that. A very large file
 * (`isLargePatch`) that is expanded by Expand all still waits behind its Show diff button; one
 * expanded by its own click, or carrying comments, is drawn. Kept per session and diff view
 * (`key`): another view starts again.
 */
export interface DiffExpansion {
  key: string;
  /** Set by Expand all (true) or Collapse all (false); null: each file's default. */
  all: boolean | null;
  /** A file the user opened or closed by itself, by path. */
  overrides: Record<string, boolean>;
  /** Large files the user asked to draw. */
  drawLarge: string[];
}

export const freshExpansion = (key: string): DiffExpansion => ({
  key,
  all: null,
  overrides: {},
  drawLarge: [],
});

/** What a file's default depends on. */
export interface FileContext {
  /** The diff has only this file. */
  single: boolean;
  /** Review comments sit on this file's lines. */
  annotated: boolean;
}

/** Whether `path` is expanded. Pure. */
export function isFileOpen(e: DiffExpansion, path: string, ctx: FileContext): boolean {
  return e.overrides[path] ?? e.all ?? (ctx.single || ctx.annotated);
}

/** Whether an expanded large file is drawn rather than waiting behind Show diff. Pure. */
export function drawsLarge(e: DiffExpansion, path: string, ctx: FileContext): boolean {
  return ctx.annotated || e.drawLarge.includes(path);
}

/** Open or close one file by itself; opening it this way also draws it when large. Pure. */
export function setFileOpen(e: DiffExpansion, path: string, open: boolean): DiffExpansion {
  return {
    ...e,
    overrides: { ...e.overrides, [path]: open },
    drawLarge: open && !e.drawLarge.includes(path) ? [...e.drawLarge, path] : e.drawLarge,
  };
}

/** Expand or collapse every file, dropping the per-file choices. Pure. */
export function setAllOpen(e: DiffExpansion, open: boolean): DiffExpansion {
  return { ...e, all: open, overrides: {} };
}
