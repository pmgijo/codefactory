import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import type {
  AddBriefSourceRequest,
  AddStudioSourceRequest,
  StudioDoc,
  StudioSource,
  StudioSourcePurpose,
  StudioView,
} from "@codefactory/contracts";
import { badRequest, conflict, notFound } from "../errors";
import { normalizeCloneUrl } from "../projects/detect";
import { readSource } from "../requirements/sources";
import { prepareSourceText } from "../requirements/text";
import { clausesOf } from "./clauses";
import { legacyRoot } from "./legacy-files";
import { checkSourcePath, readText, SOURCE_FILE_MAX, sourceText } from "./material";
import type { StudioService } from "./studio-service";

/** Sources one project keeps. */
export const STUDIO_SOURCES_MAX = 40;

/**
 * Sources: what Studio reads beside the code. Adding one reads it into evidence in the background
 * (`evidence.ts`); a synthesis (`synthesis.ts`) turns the evidence into the map.
 */
export class StudioScans {
  constructor(private readonly studio: StudioService) {}

  private root(projectId: string): string {
    return this.studio.deps.project(projectId).path;
  }

  async addSource(projectId: string, req: AddStudioSourceRequest): Promise<StudioView> {
    const doc = this.studio.doc(projectId);
    if (doc.sources.length >= STUDIO_SOURCES_MAX) {
      throw conflict(
        `A project keeps at most ${STUDIO_SOURCES_MAX} sources`,
        "studio_sources_full",
      );
    }
    if (req.kind === "legacy" && doc.sources.some((s) => s.kind === "legacy")) {
      throw conflict("The project already has a legacy source", "studio_legacy_exists");
    }
    // The live app's website is read page by page into the modernisation checklist.
    if (req.kind === "legacy" && looksLikeSite(req.path)) {
      if (doc.sources.some((s) => s.kind === "site"))
        throw conflict("The project already has its live app's website", "studio_site_exists");
      return this.studio.currentApp.start(projectId, new URL(req.path.trim()).href);
    }
    // A legacy app on GitHub (or any git URL) is cloned once into the data folder.
    const repoUrl = req.kind === "legacy" && looksLikeRepo(req.path) ? req.path.trim() : null;
    const path =
      req.kind === "note"
        ? ""
        : repoUrl
          ? await this.cloneLegacy(projectId, repoUrl)
          : req.kind === "legacy"
            ? legacySourcePath(this.root(projectId), req.path)
            : checkSourcePath(this.root(projectId), req.kind, req.path);
    if (path && doc.sources.some((s) => s.kind === req.kind && s.path === path)) {
      throw conflict(`${path} is already a source`, "studio_source_duplicate");
    }
    const sourceId = randomUUID();
    this.studio.update(projectId, (d) => ({
      ...d,
      sources: [
        ...d.sources,
        {
          id: sourceId,
          kind: req.kind,
          title: req.title,
          use: req.use,
          useNote: req.useNote,
          path,
          text: req.kind === "note" ? req.text : "",
          readKind: null,
          origin: null,
          url: repoUrl,
          chars: 0,
          truncated: false,
          // A policy or procedure file is watched clause by clause (`signals.ts`).
          clauses:
            req.kind === "file" || req.kind === "note"
              ? clausesOf(req.kind === "note" ? req.text : sourceTextAt(this.root(projectId), path))
              : [],
          checkedAt: null,
          evidence: null,
          addedAt: this.studio.now().toISOString(),
        },
      ],
    }));
    // A legacy app is read module by module (`legacy.ts`); every other source into evidence.
    return req.kind === "legacy"
      ? this.studio.view(projectId)
      : this.studio.evidence.read(projectId, sourceId);
  }

  /** Clone a legacy repository (shallow, with the person's own git sign-in); answers its folder. */
  private async cloneLegacy(projectId: string, input: string): Promise<string> {
    const { clone, legacyClones } = this.studio.deps;
    if (!clone || !legacyClones) {
      throw conflict(
        "Cloning isn't available here: clone it yourself and add its folder",
        "studio_clone_unavailable",
      );
    }
    const { url, name } = normalizeCloneUrl(input);
    const dest = join(legacyClones, projectId, name.replace(/[^A-Za-z0-9._-]/g, "-"));
    if (!existsSync(join(dest, ".git"))) await clone(url, dest);
    return dest;
  }

  /**
   * Read a meeting, chat, email, document, link or Teams source the way Requirements does, and
   * keep its text (tidied, with secrets masked) in the data folder for scans to read.
   */
  async addReadSource(
    projectId: string,
    req: AddBriefSourceRequest & Partial<StudioSourcePurpose>,
  ): Promise<StudioView> {
    const files = this.studio.deps.sourceFiles;
    if (!files) throw conflict("Read sources aren't available here", "studio_read_unavailable");
    const full = () => this.studio.doc(projectId).sources.length >= STUDIO_SOURCES_MAX;
    if (full()) {
      throw conflict(
        `A project keeps at most ${STUDIO_SOURCES_MAX} sources`,
        "studio_sources_full",
      );
    }
    const read = await readSource(req, this.studio.deps.readers);
    const stored = prepareSourceText(read.text);
    if (stored.chars < 20)
      throw badRequest("That source has almost no text", "studio_source_empty");
    // Read again: the source was read over the network, and another may have been added since.
    const used = new Set(this.studio.doc(projectId).sources.map((s) => s.id));
    let n = 1;
    while (used.has(`s${n}`)) n++;
    const id = `s${n}`;
    files.write(projectId, id, stored.text);
    this.studio.update(projectId, (d) => ({
      ...d,
      sources: [
        ...d.sources,
        {
          id,
          kind: "read",
          title: read.title.slice(0, 300),
          use: req.use ?? "needs",
          useNote: req.useNote ?? "",
          path: "",
          text: "",
          readKind: read.kind,
          origin: read.origin,
          url: read.url,
          chars: stored.chars,
          truncated: stored.truncated,
          clauses: clausesOf(stored.text),
          checkedAt: null,
          evidence: null,
          addedAt: this.studio.now().toISOString(),
        },
      ],
    }));
    return this.studio.evidence.read(projectId, id);
  }

  /** Every source as the agent reads it: id, title and text (empty when it can't be read). */
  readSources(projectId: string, doc: StudioDoc): { id: string; title: string; text: string }[] {
    const root = this.root(projectId);
    // The legacy app is read module by module (`legacy.ts`), not whole.
    return doc.sources
      .filter((s) => s.kind !== "legacy" && s.kind !== "site")
      .map((s) => ({
        id: s.id,
        title: s.title,
        text: this.text(projectId, root, s),
      }));
  }

  /** The text a scan reads from a source. */
  private text(projectId: string, root: string, source: StudioSource): string {
    if (source.kind !== "read") return sourceText(root, source);
    try {
      return (this.studio.deps.sourceFiles?.read(projectId, source.id) ?? "").slice(
        0,
        SOURCE_FILE_MAX,
      );
    } catch {
      return "";
    }
  }

  /** Change what a source is for, and read it again for that. */
  setPurpose(projectId: string, sourceId: string, purpose: StudioSourcePurpose): StudioView {
    if (!this.studio.doc(projectId).sources.some((s) => s.id === sourceId))
      throw notFound(`No source ${sourceId}`, "studio_source_not_found");
    if (this.studio.isRunning(projectId, `evidence:${sourceId}`))
      throw conflict(
        "This source is still being read; try again in a moment",
        "studio_source_reading",
      );
    this.studio.update(projectId, (d) => ({
      ...d,
      sources: d.sources.map((s) => (s.id === sourceId ? { ...s, ...purpose } : s)),
    }));
    return this.studio.evidence.read(projectId, sourceId);
  }

  removeSource(projectId: string, sourceId: string): StudioView {
    const doc = this.studio.doc(projectId);
    const source = doc.sources.find((s) => s.id === sourceId);
    if (!source) throw notFound(`No source ${sourceId}`, "studio_source_not_found");
    if (source.kind === "read") this.studio.deps.sourceFiles?.remove(projectId, source.id);
    this.studio.update(projectId, (d) => ({
      ...d,
      sources: d.sources.filter((s) => s.id !== sourceId),
      ...(source.kind === "site"
        ? { currentApp: null, evidence: d.evidence.filter((e) => e.sourceId !== sourceId) }
        : {}),
    }));
    return this.studio.view(projectId);
  }
}

/** The legacy source's path as stored: relative inside the project, absolute outside it. */
function legacySourcePath(projectRoot: string, path: string): string {
  const abs = legacyRoot(projectRoot, path);
  const rel = relative(realpathSync(projectRoot), abs);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : abs;
}

const GIT_HOST =
  /^(?:www\.)?(?:github\.com|gitlab\.|bitbucket\.|dev\.azure\.com|codeberg\.org|git\.)/i;

/** True for a website's address, rather than a repository's. */
export function looksLikeSite(path: string): boolean {
  try {
    const u = new URL(path.trim());
    return u.protocol === "https:" && !GIT_HOST.test(u.host) && !/\.git\/?$/.test(u.pathname);
  } catch {
    return false;
  }
}

/** True for a git URL or GitHub owner/repo, rather than a folder. */
function looksLikeRepo(path: string): boolean {
  const v = path.trim();
  return (
    /^(https?:\/\/|ssh:\/\/|git@[\w.-]+:)/i.test(v) ||
    (/^[\w.-]+\/[\w.-]+$/.test(v) && !existsSync(v))
  );
}

/** A project file's text, for its clauses when it is added; empty when it can't be read. */
function sourceTextAt(root: string, path: string): string {
  try {
    return readText(isAbsolute(path) ? path : join(root, path), SOURCE_FILE_MAX);
  } catch {
    return "";
  }
}
