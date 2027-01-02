import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type AddBriefSourceRequest,
  type AnswerQuestionRequest,
  BRIEF_MAX_SOURCES,
  type BriefSource,
  type BriefSourceText,
  type BriefSummary,
  type BriefView,
  type CreateBriefRequest,
  type DraftBriefRequest,
  isActiveSession,
  type Project,
  type ProviderInfo,
  REQUIREMENTS_WORK_KEY_PREFIX,
  type RequirementsBrief,
  StartSessionRequest as StartSchema,
  type StartSessionRequest,
  type StartSessionResponse,
  type UpdateRequirementRequest,
} from "@codefactory/contracts";
import { replaceFileSync } from "../../replace-file";
import { badRequest, conflict, notFound, ServiceError } from "../errors";
import { resolveInside } from "../files/path-guard";
import type { SessionRepo } from "../sessions/repo";
import { requirementsDocument } from "./doc";
import type { BriefFiles } from "./files";
import { editRequirement } from "./merge";
import { firstDraftBrief, redraftMessage } from "./prompts";
import { briefFindings, canApprove } from "./quality";
import { readSource, type SourceReaders } from "./sources";
import type { BriefStore } from "./store";
import { prepareSourceText } from "./text";

/** The session service, as briefs use it. */
export interface BriefSessionPort {
  start(req: StartSessionRequest): Promise<StartSessionResponse>;
  send(
    sessionId: string,
    req: {
      input: { text: string; attachments: []; from: "codefactory" | "user" };
      whenBusy: "queue";
    },
    from: "codefactory" | "user",
  ): Promise<unknown>;
}

export interface BriefServiceDeps {
  store: BriefStore;
  files: BriefFiles;
  projects: { get(id: string): Project };
  repo: Pick<SessionRepo, "find">;
  sessions: BriefSessionPort;
  /** How sources are read; a test scripts the page download. */
  readers?: SourceReaders;
  providers: () => ProviderInfo[];
  configuredProvider: (projectId: string) => string | null;
  providerReady: (providerId: string) => Promise<{ runnable: boolean; message: string | null }>;
  now: () => Date;
  log?: (message: string) => void;
}

/** Lowercase words joined by dashes, for the document's file name. */
export function slugify(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug || "brief";
}

/**
 * Requirements briefs (§12.9): what a person does with one. The analyst's side (its reads and
 * submissions) is `BriefAnalystTools`; issues and progress are `BriefWork`.
 */
export class BriefService {
  constructor(private readonly deps: BriefServiceDeps) {}

  /** A brief of the project, or 404. */
  get(projectId: string, briefId: string): RequirementsBrief {
    const brief = this.deps.store.find(briefId);
    if (!brief || brief.projectId !== projectId) {
      throw notFound("No such requirements brief", "brief_not_found");
    }
    return brief;
  }

  save(brief: RequirementsBrief): RequirementsBrief {
    return this.deps.store.save({ ...brief, updatedAt: this.deps.now().toISOString() });
  }

  /** The analyst's session status and whether it is working now. */
  analyst(brief: RequirementsBrief): Pick<BriefView, "analyst" | "working"> {
    const session = brief.sessionId ? this.deps.repo.find(brief.sessionId)?.session : undefined;
    if (!session) return { analyst: null, working: false };
    return {
      analyst: { sessionId: session.id, status: session.status },
      working: isActiveSession(session),
    };
  }

  list(projectId: string): BriefSummary[] {
    this.deps.projects.get(projectId);
    return this.deps.store
      .list(projectId)
      .filter((b) => !b.archivedAt)
      .map((b) => {
        const reqs = b.draft?.requirements ?? [];
        const issues = b.workItems.flatMap((w) => w.issues);
        return {
          id: b.id,
          title: b.title,
          slug: b.slug,
          sources: b.sources.length,
          requirements: reqs.length,
          accepted: reqs.filter((r) => r.status === "accepted").length,
          openQuestions: b.draft?.questions.filter((q) => !q.answer).length ?? 0,
          workItems: b.workItems.length,
          issues: issues.length,
          done: 0,
          approvedAt: b.approval?.at ?? null,
          working: this.analyst(b).working,
          updatedAt: b.updatedAt,
        };
      });
  }

  create(projectId: string, req: CreateBriefRequest): RequirementsBrief {
    this.deps.projects.get(projectId);
    const taken = new Set(this.deps.store.list(projectId).map((b) => b.slug));
    const base = slugify(req.title);
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    const now = this.deps.now().toISOString();
    return this.deps.store.save({
      id: randomUUID(),
      projectId,
      title: req.title,
      slug,
      provider: null,
      sessionId: null,
      sources: [],
      draft: null,
      approval: null,
      workItems: [],
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  rename(projectId: string, briefId: string, title: string): RequirementsBrief {
    return this.save({ ...this.get(projectId, briefId), title });
  }

  archive(projectId: string, briefId: string, deleteDocument = false): RequirementsBrief {
    const brief = this.get(projectId, briefId);
    if (brief.archivedAt) return brief;
    if (deleteDocument) {
      const project = this.deps.projects.get(projectId);
      const file = resolveInside(
        project.path,
        join(".codefactory", "requirements", `${brief.slug}.md`),
      );
      rmSync(file, {
        force: true,
      });
    }
    return this.save({ ...brief, archivedAt: this.deps.now().toISOString() });
  }

  // ------------------------------------------------------------ sources

  async addSource(
    projectId: string,
    briefId: string,
    req: AddBriefSourceRequest,
  ): Promise<RequirementsBrief> {
    const before = this.get(projectId, briefId);
    if (before.sources.length >= BRIEF_MAX_SOURCES) {
      throw conflict(`A brief holds at most ${BRIEF_MAX_SOURCES} sources`, "brief_sources_full");
    }
    const read = await readSource(req, this.deps.readers);
    const stored = prepareSourceText(read.text);
    if (stored.chars < 20) throw badRequest("That source has almost no text", "brief_source_empty");
    // Read again: the source was read over the network, and another may have been added since.
    const brief = this.get(projectId, briefId);
    const same = brief.sources.find((s) => s.hash === stored.hash);
    if (same)
      throw conflict(
        `That's the same text as ${same.id} (${same.title})`,
        "brief_source_duplicate",
      );
    const used = new Set(brief.sources.map((s) => s.id));
    let n = 1;
    while (used.has(`s${n}`)) n++;
    const source: BriefSource = {
      id: `s${n}`,
      kind: read.kind,
      title: read.title,
      url: read.url,
      origin: read.origin,
      chars: stored.chars,
      hash: stored.hash,
      masked: stored.masked,
      truncated: stored.truncated,
      addedAt: this.deps.now().toISOString(),
    };
    this.deps.files.write(brief.id, source.id, stored.text);
    return this.save({ ...brief, sources: [...brief.sources, source] });
  }

  removeSource(projectId: string, briefId: string, sourceId: string): RequirementsBrief {
    const brief = this.get(projectId, briefId);
    if (!brief.sources.some((s) => s.id === sourceId)) {
      throw notFound("No such source", "brief_source_not_found");
    }
    this.deps.files.remove(brief.id, sourceId);
    return this.save({ ...brief, sources: brief.sources.filter((s) => s.id !== sourceId) });
  }

  sourceText(projectId: string, briefId: string, sourceId: string): BriefSourceText {
    const brief = this.get(projectId, briefId);
    if (!brief.sources.some((s) => s.id === sourceId)) {
      throw notFound("No such source", "brief_source_not_found");
    }
    return { id: sourceId, text: this.deps.files.read(brief.id, sourceId) ?? "" };
  }

  // ------------------------------------------------------------ the analyst

  /**
   * Ask for a draft: the first starts the analyst session with the method and the sources; a
   * later one tells the same session what changed. Its submission arrives through its tool.
   */
  async draft(
    projectId: string,
    briefId: string,
    req: DraftBriefRequest,
  ): Promise<RequirementsBrief> {
    const brief = this.get(projectId, briefId);
    if (brief.sources.length === 0) {
      throw badRequest("Add at least one source first", "brief_no_sources");
    }
    const session = brief.sessionId ? this.deps.repo.find(brief.sessionId)?.session : undefined;
    if (session && !session.archivedAt) {
      const newer = brief.draft
        ? brief.sources.filter((s) => s.addedAt > (brief.draft?.submittedAt ?? ""))
        : brief.sources;
      await this.send(session.id, redraftMessage(brief, newer, req.note), "codefactory");
      return brief;
    }
    const provider = await this.pickProvider(projectId, req.provider ?? brief.provider);
    const sessionId = await this.startAnalyst(brief, provider, firstDraftBrief(brief, req.note));
    return this.save({ ...this.get(projectId, briefId), provider, sessionId });
  }

  async send(sessionId: string, text: string, from: "codefactory" | "user"): Promise<void> {
    await this.deps.sessions.send(
      sessionId,
      { input: { text, attachments: [], from }, whenBusy: "queue" },
      from,
    );
  }

  private async startAnalyst(brief: RequirementsBrief, provider: string, text: string) {
    const title = `Requirements: ${brief.title}`.slice(0, 200);
    const base = {
      projectId: brief.projectId,
      provider,
      purpose: title,
      title,
      workKey: `${REQUIREMENTS_WORK_KEY_PREFIX}${brief.id}`,
      workspace: { mode: "repo_root" as const },
      input: { text, attachments: [], from: "codefactory" as const },
    };
    let result: StartSessionResponse;
    try {
      result = await this.deps.sessions.start(
        StartSchema.parse({ ...base, autonomy: "read_only" }),
      );
    } catch (error) {
      if (!(error instanceof ServiceError) || error.code !== "read_only_unsupported") throw error;
      result = await this.deps.sessions.start(
        StartSchema.parse({ ...base, autonomy: "supervised" }),
      );
    }
    if (result.status === "started" || result.status === "queued" || result.status === "joined") {
      return result.sessionId;
    }
    if (result.status === "conflict") {
      const existing = result.existing.find((w) => w.sessionId)?.sessionId;
      if (existing) return existing;
    }
    throw conflict(`The analyst session didn't start (${result.status})`, "brief_analyst_failed");
  }

  /**
   * The analyst's provider: the one asked for, else the project's configured one, else the first
   * offered that gives sessions CodeFactory's tools and can take work now.
   */
  private async pickProvider(projectId: string, wanted: string | null | undefined) {
    const offered = this.deps.providers();
    const named = wanted ?? this.deps.configuredProvider(projectId);
    const pick = named ? offered.filter((p) => p.id === named) : offered;
    const capable = pick.filter((p) => p.capabilities.mcp);
    if (named && capable.length === 0) {
      throw badRequest(
        `That provider can't be the analyst: its sessions don't get CodeFactory's tools`,
        "brief_provider_unsupported",
      );
    }
    const reasons: string[] = [];
    for (const p of capable) {
      const ready = await this.deps.providerReady(p.id);
      if (ready.runnable) return p.id;
      reasons.push(ready.message ?? `${p.displayName} can't take new work`);
    }
    throw conflict(
      `No provider can be the analyst: ${reasons.join("; ") || "none gives its sessions CodeFactory's tools"}`,
      "brief_no_provider",
    );
  }

  // ------------------------------------------------------------ the person's decisions

  updateRequirement(
    projectId: string,
    briefId: string,
    requirementId: string,
    req: UpdateRequirementRequest,
  ): RequirementsBrief {
    const brief = this.get(projectId, briefId);
    if (!brief.draft) throw conflict("There's no draft yet", "brief_no_draft");
    const draft = editRequirement(brief.draft, requirementId, req);
    if (!draft) throw notFound(`No requirement ${requirementId}`, "brief_requirement_not_found");
    return this.save({ ...brief, draft, approval: null });
  }

  /** Accept every requirement still proposed (the person reviewed the list). */
  acceptAll(projectId: string, briefId: string): RequirementsBrief {
    const brief = this.get(projectId, briefId);
    if (!brief.draft) throw conflict("There's no draft yet", "brief_no_draft");
    const requirements = brief.draft.requirements.map((r) =>
      r.status === "proposed" ? { ...r, status: "accepted" as const } : r,
    );
    return this.save({ ...brief, draft: { ...brief.draft, requirements }, approval: null });
  }

  answer(
    projectId: string,
    briefId: string,
    questionId: string,
    req: AnswerQuestionRequest,
  ): RequirementsBrief {
    const brief = this.get(projectId, briefId);
    if (!brief.draft) throw conflict("There's no draft yet", "brief_no_draft");
    const found = brief.draft.questions.some((q) => q.id === questionId);
    if (!found) throw notFound(`No question ${questionId}`, "brief_question_not_found");
    const at = req.answer ? this.deps.now().toISOString() : null;
    const questions = brief.draft.questions.map((q) =>
      q.id === questionId ? { ...q, answer: req.answer || null, answeredAt: at } : q,
    );
    return this.save({ ...brief, draft: { ...brief.draft, questions }, approval: null });
  }

  /**
   * Approve the draft: write `.codefactory/requirements/<slug>.md` into the project's folder.
   * Refused while a finding blocks it (an accepted must without criteria, an unanswered question
   * an accepted requirement depends on). Committing the file is the person's.
   */
  approve(projectId: string, briefId: string): RequirementsBrief {
    const brief = this.get(projectId, briefId);
    const draft = brief.draft;
    if (!draft) throw conflict("There's no draft yet", "brief_no_draft");
    if (!draft.requirements.some((r) => r.status === "accepted")) {
      throw conflict("Accept at least one requirement first", "brief_nothing_accepted");
    }
    const blocking = briefFindings(brief).filter((f) => f.severity === "block");
    if (!canApprove(briefFindings(brief))) {
      throw conflict(
        `Settle these first: ${blocking.map((f) => `${f.target} ${f.message}`).join(" ")}`,
        "brief_blocked",
      );
    }
    const project = this.deps.projects.get(projectId);
    const path = `.codefactory/requirements/${brief.slug}.md`;
    const at = this.deps.now();
    const file = resolveInside(project.path, path);
    mkdirSync(dirname(file), { recursive: true });
    resolveInside(project.path, path);
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, requirementsDocument(brief, draft, at), "utf8");
    replaceFileSync(tmp, file);
    return this.save({ ...brief, approval: { at: at.toISOString(), path, round: draft.round } });
  }
}
