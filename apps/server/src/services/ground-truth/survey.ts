import { randomUUID } from "node:crypto";
import {
  GROUND_TRUTH_WORK_KEY_PREFIX,
  type GroundTruth,
  type GroundTruthSurvey,
  type InboxItem,
  isActiveSession,
  type ProviderInfo,
  type RawEventEnvelope,
  type Session,
  StartSessionRequest,
  type StartSessionRequestInit,
  SURVEY_DRAFT_SLUGS,
  type SurveyDraftKind,
  type SurveyDraftSubmission,
} from "@codefactory/contracts";
import type { ContextDrafts } from "../context/drafts";
import type { ImportSessionPort, ProviderReadiness } from "../context/import/context";
import { failureOf, isProviderFailure } from "../context/import/sessions";
import { badRequest, conflict, errorMessage, forbidden, ServiceError } from "../errors";
import type { InboxService } from "../inbox-service";
import type { ProjectService } from "../projects/project-service";
import type { SessionRepo } from "../sessions/repo";
import type { GroundTruthService } from "./ground-truth-service";
import type { GroundTruthStore } from "./store";
import { surveyBrief, surveyReminder } from "./survey-prompt";

/** Reminders a surveyor gets after turns that end without finishing, before the survey ends. */
export const SURVEY_REMINDERS = 2;

const KINDS = Object.keys(SURVEY_DRAFT_SLUGS) as SurveyDraftKind[];

export interface GroundTruthSurveysDeps {
  store: GroundTruthStore;
  groundTruth: Pick<GroundTruthService, "scan" | "waitingDrafts">;
  projects: Pick<ProjectService, "get">;
  repo: Pick<SessionRepo, "find" | "list" | "turnCount" | "rootTurnIds" | "turn">;
  sessions: ImportSessionPort;
  drafts: Pick<ContextDrafts, "submitSurvey">;
  inbox: Pick<InboxService, "find" | "put">;
  subscribe: (listener: (events: RawEventEnvelope[]) => void) => () => void;
  providers: () => ProviderInfo[];
  configuredProvider: (projectId: string) => string | null;
  providerReady: (providerId: string) => Promise<ProviderReadiness>;
  now?: () => Date;
  log?: (message: string) => void;
}

/** `ground-truth:<projectId>:<surveyId>`. */
export function surveyWorkKey(projectId: string, surveyId: string): string {
  return `${GROUND_TRUTH_WORK_KEY_PREFIX}${projectId}:${surveyId}`;
}

/**
 * The ground-truth survey (§12.8): one Read-only agent session per project that writes four
 * documents as context drafts. Drafts wait in `.codefactory/context-drafts/`, which no brief or
 * agent tool reads, so the surveyor's text reaches no other agent before a person approved it.
 */
export class GroundTruthSurveys {
  private unsubscribe: (() => void) | undefined;

  constructor(private readonly deps: GroundTruthSurveysDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  start(): void {
    this.unsubscribe ??= this.deps.subscribe((events) => this.onEvents(events));
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  /** A project entered a factory mode: survey it, unless it was surveyed before. */
  async firstTime(projectId: string): Promise<void> {
    if (this.deps.store.get(projectId).survey) return;
    try {
      await this.begin(projectId, "mode_switch");
    } catch (error) {
      // Recorded on the page; it never stops the factory.
      this.deps.log?.(`ground truth: survey of ${projectId}: ${errorMessage(error)}`);
    }
  }

  /** **Survey the project**: scan again, then start a survey. One at a time per project. */
  async begin(
    projectId: string,
    trigger: GroundTruthSurvey["trigger"],
    provider?: string,
  ): Promise<GroundTruth> {
    const current = this.deps.store.get(projectId).survey;
    if (current?.status === "running") {
      throw conflict("A survey of this project is already running", "survey_running");
    }
    return this.launch(projectId, trigger, provider);
  }

  private async launch(
    projectId: string,
    trigger: GroundTruthSurvey["trigger"],
    requested?: string,
  ) {
    const gt = await this.deps.groundTruth.scan(projectId);
    const project = this.deps.projects.get(projectId);
    const id = randomUUID();
    const startedAt = this.now().toISOString();
    let provider: string;
    try {
      provider = await this.pickProvider(projectId, requested);
    } catch (error) {
      this.save(projectId, {
        id,
        sessionId: null,
        provider: requested ?? "none",
        status: "failed",
        trigger,
        drafts: [],
        reminders: 0,
        error: errorMessage(error),
        startedAt,
        finishedAt: startedAt,
      });
      throw error;
    }
    const survey: GroundTruthSurvey = {
      id,
      sessionId: null,
      provider,
      status: "running",
      trigger,
      drafts: [],
      reminders: 0,
      error: null,
      startedAt,
      finishedAt: null,
    };
    this.save(projectId, survey);
    try {
      const sessionId = await this.startSession(project.id, survey, surveyBrief(project, gt));
      return this.save(projectId, { ...survey, sessionId });
    } catch (error) {
      this.end(projectId, "failed", errorMessage(error));
      throw error;
    }
  }

  private async startSession(projectId: string, survey: GroundTruthSurvey, brief: string) {
    const title = "Survey the project";
    const base: StartSessionRequestInit = {
      projectId,
      provider: survey.provider,
      purpose: title,
      title,
      workKey: surveyWorkKey(projectId, survey.id),
      workspace: { mode: "repo_root" },
      input: { text: brief, attachments: [], from: "codefactory" },
    };
    let result: Awaited<ReturnType<ImportSessionPort["start"]>>;
    try {
      result = await this.deps.sessions.start(
        StartSessionRequest.parse({ ...base, autonomy: "read_only" }),
      );
    } catch (error) {
      if (!(error instanceof ServiceError) || error.code !== "read_only_unsupported") throw error;
      // Where read-only isn't enforced, a person approves every edit and command.
      result = await this.deps.sessions.start(
        StartSessionRequest.parse({ ...base, autonomy: "supervised" }),
      );
    }
    if (result.status === "started" || result.status === "queued" || result.status === "joined") {
      return result.sessionId;
    }
    throw new Error(`The survey's session did not start (${result.status})`);
  }

  /** The project's provider when it gives sessions CodeFactory's tools, else the first that does. */
  private async pickProvider(projectId: string, requested?: string): Promise<string> {
    const offered = this.deps.providers();
    const named = requested ?? this.deps.configuredProvider(projectId);
    const candidates = named
      ? offered.filter((p) => p.id === named)
      : offered.filter((p) => p.capabilities.mcp);
    if (named && !candidates[0]?.capabilities.mcp) {
      throw badRequest(
        `${candidates[0]?.displayName ?? named} can't run the survey: its sessions don't get CodeFactory's tools`,
        "survey_provider_unsupported",
      );
    }
    const reasons: string[] = [];
    for (const p of candidates) {
      const ready = await this.deps.providerReady(p.id);
      if (ready.runnable) return p.id;
      reasons.push(ready.message ?? `${p.displayName} can't take new work`);
    }
    throw conflict(
      `No provider can run the survey: ${reasons.join("; ") || "none gives its sessions CodeFactory's tools"}`,
      "survey_no_provider",
    );
  }

  /** A person stops a running survey; the drafts it already handed in stay. */
  async stopSurvey(projectId: string): Promise<GroundTruth> {
    const survey = this.deps.store.get(projectId).survey;
    if (survey?.status !== "running") throw conflict("No survey is running", "survey_not_running");
    const gt = this.end(projectId, "stopped", null);
    if (survey.sessionId) {
      try {
        await this.deps.sessions.stop(survey.sessionId);
      } catch (error) {
        this.deps.log?.(`ground truth: stop ${survey.sessionId}: ${errorMessage(error)}`);
      }
    }
    return gt;
  }

  /** The running survey a session holds, or null. */
  held(sessionId: string): { projectId: string; survey: GroundTruthSurvey } | null {
    const session = this.deps.repo.find(sessionId)?.session;
    if (session?.role !== "agent" || !session.projectId) return null;
    if (!session.workKey.startsWith(GROUND_TRUTH_WORK_KEY_PREFIX)) return null;
    const survey = this.deps.store.get(session.projectId).survey;
    if (survey?.status !== "running" || survey.sessionId !== sessionId) return null;
    if (session.workKey !== surveyWorkKey(session.projectId, survey.id)) return null;
    return { projectId: session.projectId, survey };
  }

  private need(sessionId: string) {
    const held = this.held(sessionId);
    if (!held) {
      throw forbidden("No survey is waiting for this session", "survey_not_yours");
    }
    return held;
  }

  /** The surveyor hands in one document; it becomes a draft a person reviews. */
  submitDraft(sessionId: string, submission: SurveyDraftSubmission): string {
    const { projectId, survey } = this.need(sessionId);
    const slug = SURVEY_DRAFT_SLUGS[submission.kind];
    this.deps.drafts.submitSurvey(projectId, slug, submission);
    const drafts = [
      ...survey.drafts.filter((d) => d.kind !== submission.kind),
      { kind: submission.kind, slug },
    ];
    this.save(projectId, { ...survey, drafts });
    const missing = KINDS.filter((k) => !drafts.some((d) => d.kind === k));
    return missing.length > 0
      ? `Saved as a draft for a person to review (${slug}). Still to hand in: ${missing.join(", ")}.`
      : `Saved as a draft for a person to review (${slug}). All four are in: call ground_truth_finish.`;
  }

  /** The surveyor is done. */
  finish(sessionId: string): string {
    const { projectId, survey } = this.need(sessionId);
    if (survey.drafts.length === 0) {
      return "Nothing was handed in yet: submit the documents with ground_truth_submit_draft first.";
    }
    this.end(projectId, "done", null);
    return "Thank you. The survey is finished; a person will review the drafts. End your turn now.";
  }

  private save(projectId: string, survey: GroundTruthSurvey): GroundTruth {
    return this.deps.store.update(projectId, (gt) => ({ ...gt, survey }));
  }

  private end(projectId: string, status: GroundTruthSurvey["status"], error: string | null) {
    const gt = this.deps.store.update(projectId, (current) =>
      current.survey
        ? {
            ...current,
            survey: { ...current.survey, status, error, finishedAt: this.now().toISOString() },
          }
        : current,
    );
    this.refreshInbox(projectId);
    return gt;
  }

  private onEvents(events: RawEventEnvelope[]): void {
    for (const e of events) {
      if (e.type !== "session.updated") continue;
      const { session } = e.payload as { session: Session };
      if (session.role !== "agent" || !session.workKey.startsWith(GROUND_TRUTH_WORK_KEY_PREFIX)) {
        continue;
      }
      try {
        this.afterSession(session);
      } catch (error) {
        this.deps.log?.(`ground truth: survey session ${session.id}: ${errorMessage(error)}`);
      }
    }
  }

  /** A surveyor's turn ended: remind it, or end the survey when the reminders are spent. */
  private afterSession(session: Session): void {
    const held = this.held(session.id);
    if (!held) return;
    const { projectId, survey } = held;
    const failure = failureOf(this.deps, session);
    if (session.status === "failed" || session.status === "stopped" || session.archivedAt) {
      this.end(
        projectId,
        survey.drafts.length > 0 && !failure ? "done" : "failed",
        failure?.message ?? "The survey's session ended",
      );
      return;
    }
    if (isActiveSession(session) || session.status !== "idle") return;
    if (isProviderFailure(failure)) {
      this.end(projectId, "failed", failure?.message ?? "The provider failed");
      return;
    }
    const turns = this.deps.repo.rootTurnIds(session).length;
    if (turns < survey.reminders + 1) return;
    if (survey.reminders >= SURVEY_REMINDERS) {
      this.end(
        projectId,
        survey.drafts.length > 0 ? "done" : "failed",
        survey.drafts.length > 0
          ? null
          : "The surveyor ended its turns without handing in a document",
      );
      return;
    }
    this.save(projectId, { ...survey, reminders: survey.reminders + 1 });
    const missing = KINDS.filter((k) => !survey.drafts.some((d) => d.kind === k));
    void this.deps.sessions
      .send(
        session.id,
        {
          input: { text: surveyReminder(missing), attachments: [], from: "codefactory" },
          whenBusy: "queue",
        },
        "codefactory",
      )
      .catch((error: unknown) =>
        this.deps.log?.(`ground truth: remind ${session.id}: ${errorMessage(error)}`),
      );
  }

  /**
   * The one inbox item a project's ground truth has: open while a finished survey's drafts
   * wait for a person, closed once none does.
   */
  refreshInbox(projectId: string): void {
    const id = `inbox:ground-truth:${projectId}`;
    const existing = this.deps.inbox.find(id);
    const gt = this.deps.store.get(projectId);
    const waiting = this.deps.groundTruth.waitingDrafts(projectId);
    const finished = gt.survey && gt.survey.status !== "running";
    const now = this.now().toISOString();
    if (!finished || waiting.length === 0) {
      if (existing?.status === "open") {
        this.deps.inbox.put({ ...existing, status: "resolved", resolvedAt: now, updatedAt: now });
      }
      return;
    }
    const gates = gt.proposal.gates.length;
    const body = `${waiting.length} draft${waiting.length === 1 ? "" : "s"} from the survey and ${gates} proposed gate${gates === 1 ? "" : "s"} wait on the project's Ground truth page (Context, then Ground truth). Nothing reaches an agent until you approve it.`;
    if (existing?.status === "open" && existing.body === body) return;
    const item: InboxItem = {
      id,
      kind: "message",
      status: "open",
      notify: "needs_you",
      priority: "normal",
      title: "Review the project's ground truth",
      body,
      projectId,
      sessionId: null,
      threadId: null,
      itemId: null,
      requestId: null,
      issue: null,
      pr: null,
      automationRunId: null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      resolvedAt: null,
      resolution: null,
    };
    this.deps.inbox.put(item);
  }
}
