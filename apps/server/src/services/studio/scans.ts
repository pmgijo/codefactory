import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import {
  type AddBriefSourceRequest,
  type AddStudioSourceRequest,
  STUDIO_SCANS_KEPT,
  type StudioDoc,
  type StudioScan,
  type StudioSource,
  type StudioView,
} from "@codefactory/contracts";
import { badRequest, conflict, notFound } from "../errors";
import { normalizeCloneUrl } from "../projects/detect";
import { readSource } from "../requirements/sources";
import { prepareSourceText } from "../requirements/text";
import { clausesOf } from "./clauses";
import { legacyRoot } from "./legacy-files";
import { checkSourcePath, codeOutline, readText, SOURCE_FILE_MAX, sourceText } from "./material";
import { countBacklog, mergeScan } from "./merge";
import { parseJsonObject, SCAN_SYSTEM, ScanAnswer, scanPrompt } from "./prompts";
import type { StudioService } from "./studio-service";
import { visionForScan } from "./vision";

/** How long the agent may take to scan. */
const SCAN_TIMEOUT_MS = 300_000;
/**
 * The scan as a whole gives up after this, even while the agent call (or its fallback to the next
 * agent) still waits, so the page never spins without an end.
 */
export const SCAN_DEADLINE_MS = SCAN_TIMEOUT_MS + 60_000;
/** Sources one project keeps. */
export const STUDIO_SOURCES_MAX = 40;

/**
 * Sources and scans: what a scan reads beside the code, and the scans themselves. A scan reads
 * the vision file, the sources and the code's outline, asks the utility model for the map
 * and the missing work, and merges the answer into the backlog (`merge.ts`).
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
    this.studio.update(projectId, (d) => ({
      ...d,
      sources: [
        ...d.sources,
        {
          id: randomUUID(),
          kind: req.kind,
          title: req.title,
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
          addedAt: this.studio.now().toISOString(),
        },
      ],
    }));
    return this.studio.view(projectId);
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
  async addReadSource(projectId: string, req: AddBriefSourceRequest): Promise<StudioView> {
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
          path: "",
          text: "",
          readKind: read.kind,
          origin: read.origin,
          url: read.url,
          chars: stored.chars,
          truncated: stored.truncated,
          clauses: clausesOf(stored.text),
          checkedAt: null,
          addedAt: this.studio.now().toISOString(),
        },
      ],
    }));
    return this.studio.view(projectId);
  }

  /** Every source as the agent reads it: id, title and text (empty when it can't be read). */
  readSources(projectId: string, doc: StudioDoc): { id: string; title: string; text: string }[] {
    const root = this.root(projectId);
    // The legacy app is read module by module (`legacy.ts`), not whole.
    return doc.sources
      .filter((s) => s.kind !== "legacy")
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

  removeSource(projectId: string, sourceId: string): StudioView {
    const doc = this.studio.doc(projectId);
    const source = doc.sources.find((s) => s.id === sourceId);
    if (!source) throw notFound(`No source ${sourceId}`, "studio_source_not_found");
    if (source.kind === "read") this.studio.deps.sourceFiles?.remove(projectId, source.id);
    this.studio.update(projectId, (d) => ({
      ...d,
      sources: d.sources.filter((s) => s.id !== sourceId),
    }));
    return this.studio.view(projectId);
  }

  /** Start a scan in the background; 409 `studio_scan_running` while one runs. */
  run(projectId: string, focus: string): StudioView {
    if (this.studio.isRunning(projectId, "scan")) {
      throw conflict("A scan is already running", "studio_scan_running");
    }
    const scan: StudioScan = {
      id: randomUUID(),
      status: "running",
      startedAt: this.studio.now().toISOString(),
      finishedAt: null,
      read: [],
      summary: focus ? `Scanning ${focus}` : "",
      error: null,
      step: "Reading the vision file, the sources and the code",
      counts: null,
    };
    this.studio.update(projectId, (d) => ({
      ...d,
      scans: [scan, ...d.scans].slice(0, STUDIO_SCANS_KEPT),
    }));
    this.studio.runInBackground(projectId, "scan", () => this.scan(projectId, scan.id, focus));
    return this.studio.view(projectId);
  }

  /** Change a scan that is still running; one that already ended (gave up) stays as it is. */
  private finish(
    projectId: string,
    scanId: string,
    change: (doc: StudioDoc, s: StudioScan) => StudioDoc,
  ) {
    this.studio.update(projectId, (doc) => {
      const scan = doc.scans.find((s) => s.id === scanId);
      return scan?.status === "running" ? change(doc, scan) : doc;
    });
  }

  private async scan(projectId: string, scanId: string, focus: string): Promise<void> {
    const at = () => this.studio.now().toISOString();
    const replace = (doc: StudioDoc, next: StudioScan) => ({
      ...doc,
      scans: doc.scans.map((s) => (s.id === scanId ? next : s)),
    });
    try {
      const doc = this.studio.doc(projectId);
      const root = this.root(projectId);
      const vision = visionForScan(this.studio.deps.project(projectId));
      const sources = this.readSources(projectId, doc);
      const outline = codeOutline(root);
      const read = [
        vision ? `Vision file, ${vision.goals.length} goals` : "No vision file",
        ...sources.map((s) =>
          s.text ? `Source: ${s.title}` : `Source: ${s.title} (couldn't be read)`,
        ),
        `Code outline: ${outline.paths.length} paths${outline.truncated ? " (first part)" : ""}${outline.readme ? ", README" : ""}`,
      ];
      const known = doc.domains.map((d) => ({
        domain: d.name,
        capabilities: d.capabilities.map((c) => c.name),
      }));
      const prompt = scanPrompt({ vision, sources, outline, known, focus });
      const step = (text: string) =>
        this.finish(projectId, scanId, (d, s) => replace(d, { ...s, read, step: text }));
      step("Asking the agent to propose the backlog (this can take a few minutes)");
      const failures: string[] = [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      const gaveUp = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), SCAN_DEADLINE_MS);
      });
      const text = await Promise.race([
        this.studio.deps.complete("studio.scan", SCAN_SYSTEM, prompt, {
          timeoutMs: SCAN_TIMEOUT_MS,
          onFailure: (why) => {
            failures.push(why);
            step(`Asking the agent: ${why}; trying the next one`);
          },
        }),
        gaveUp,
      ]).finally(() => clearTimeout(timer));
      const answer = ScanAnswer.safeParse(parseJsonObject(text === "timeout" ? null : text));
      if (!answer.success) {
        const why = failures.length > 0 ? ` (${failures.join("; ")})` : "";
        const error =
          text === "timeout"
            ? `No answer after ${Math.round(SCAN_DEADLINE_MS / 60_000)} minutes${why}. Check the agent in Settings, Agents, and the terminal running Code Factory.`
            : text === null
              ? `No agent answered${why}. Check that an agent is installed and signed in (Settings, Agents).`
              : "The agent's answer couldn't be read. Run the scan again.";
        this.finish(projectId, scanId, (d, s) =>
          replace(d, { ...s, status: "failed", read, error, step: null, finishedAt: at() }),
        );
        return;
      }
      this.finish(projectId, scanId, (d, s) => {
        const domains = mergeScan(d.domains, answer.data, { focus: focus.length > 0 });
        return {
          ...replace(d, {
            ...s,
            status: "done",
            read,
            summary: answer.data.summary || s.summary,
            step: null,
            counts: countBacklog(domains),
            finishedAt: at(),
          }),
          domains,
        };
      });
    } catch (error) {
      this.finish(projectId, scanId, (d, s) =>
        replace(d, { ...s, status: "failed", error: String(error), step: null, finishedAt: at() }),
      );
    }
  }
}

/** The legacy source's path as stored: relative inside the project, absolute outside it. */
function legacySourcePath(projectRoot: string, path: string): string {
  const abs = legacyRoot(projectRoot, path);
  const rel = relative(realpathSync(projectRoot), abs);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : abs;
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
