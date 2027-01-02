import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { INTERNAL_BUILD, messageFrom, type Session } from "@codefactory/contracts";
import { createImageEngineRegistry, type ImageEngineRegistry } from "@codefactory/providers";
import type { Db } from "../db/client";
import type { EventStore } from "../events/store";
import { noSandboxes, type SandboxService } from "../execution/sandboxes";
import { ToolRegistry } from "../mcp/registry";
import { McpTokenStore } from "../mcp/tokens";
import { allTools } from "../mcp/tools";
import { importToolLimit } from "../mcp/tools/context-import";
import { briefToolLimit } from "../mcp/tools/requirements";
import type { HomePaths } from "../paths";
import type { SettingsStore } from "../settings-store";
import { AgentConfigService } from "./agent-config/agent-config-service";
import { reportedLoaded } from "./agent-config/reported-loaded";
import { reportedCommands } from "./agent-config/slash-commands";
import { ArtifactService } from "./artifacts";
import { AutomationService, type AutomationServiceDeps } from "./automations/automation-service";
import { TriageOnClose } from "./automations/triage-close";
import { BrowserService } from "./browser/browser-service";
import { contextBlock, contextNote, itemContextText } from "./context/brief";
import { ContextService } from "./context/context-service";
import { ContextDrafts } from "./context/drafts";
import { createSimilarityScorer } from "./context/embedding/similarity";
import { ImportFiles } from "./context/import/files";
import { type ContextImportOptions, ContextImportService } from "./context/import/import-service";
import { browserPageReader } from "./context/import/page-reader";
import { ContextImportStore } from "./context/import/store";
import { ContextStatsStore } from "./context/stats";
import { DiskService } from "./disk/disk-service";
import { ServiceError } from "./errors";
import { EvalsService } from "./evals/evals-service";
import { type Exec, runTool } from "./exec";
import { type FactoryOptions, FactoryService } from "./factory/factory-service";
import { type FactoryGithub, GithubFactoryPort } from "./factory/github-port";
import { type PatchSet, patchesAt } from "./factory/github-port-prs";
import { FILE_RESET_NOTICES, reportFileReset } from "./file-reset-notice";
import { ConfigFiles } from "./files/config-files";
import { resolveGateway } from "./gateway";
import { createGitBroker, type GitBroker } from "./git-broker";
import { GithubService, type GithubServiceDeps } from "./github/github-service";
import { projectTrustedAuthors } from "./github/review-trust";
import { GroundTruthService } from "./ground-truth/ground-truth-service";
import { GroundTruthStore } from "./ground-truth/store";
import { GroundTruthSurveys } from "./ground-truth/survey";
import { ImageService } from "./images/image-service";
import { InboxService } from "./inbox-service";
import { RunFailedSettler } from "./inbox-settle";
import { JiraService, type JiraServiceDeps } from "./jira/service";
import { GithubServicePort } from "./orchestration/github-port";
import {
  type OrchestrationOptions,
  OrchestrationService,
} from "./orchestration/orchestration-service";
import type { AutomationPort, GithubPort } from "./orchestration/ports";
import { PrGatesService } from "./pr-gates/service";
import { PrGateStore } from "./pr-gates/store";
import { redactUrls } from "./projects/detect";
import { projectDefaultProvider } from "./projects/project-config";
import { ProjectService } from "./projects/project-service";
import { ProjectRedetector } from "./projects/redetector";
import { failoverCheck, limitProbe, RejectedKeys } from "./providers/failover-check";
import { ProviderHealth } from "./providers/failover-health";
import { ProviderHistoryService } from "./providers/history";
import { BriefAnalystTools } from "./requirements/analyst-tools";
import { BriefService } from "./requirements/brief-service";
import { BriefWork } from "./requirements/brief-work";
import { BriefFiles } from "./requirements/files";
import { BriefStore } from "./requirements/store";
import {
  isRemoteRunner,
  type RunnerPort,
  type RunnerRouter,
  redetectProviders,
  singleRunner,
} from "./runner-port";
import type { SecretStore } from "./secrets";
import { FindingClaims } from "./security/claims";
import { SecurityService, type SecurityServiceDeps } from "./security/service";
import { DbSecurityReportStore } from "./security/store";
import { ArchiveOnMerge } from "./sessions/archive-on-merge";
import { AutoRetry, type AutoRetryDeps } from "./sessions/auto-retry";
import { ChecksLoop } from "./sessions/checks-loop";
import { AgentFailover } from "./sessions/failover";
import { failoverContinuation } from "./sessions/failover-continuation";
import { GeneratedImages } from "./sessions/generated-images";
import { unansweredRequest } from "./sessions/handoff-brief";
import { SessionLauncher } from "./sessions/launcher";
import { SessionLifecycle } from "./sessions/lifecycle";
import { MergeOverlap } from "./sessions/merge-overlap";
import { Outbox } from "./sessions/outbox";
import { PrFeedbackService } from "./sessions/pr-feedback";
import { QuestionBroker } from "./sessions/questions";
import { QueueService } from "./sessions/queue";
import { SessionRecovery } from "./sessions/recovery";
import { SessionRepo } from "./sessions/repo";
import { reviewsHolding } from "./sessions/review";
import { SessionService } from "./sessions/session-service";
import { UnwatchedApprovals, type UnwatchedApprovalsDeps } from "./sessions/unwatched-approvals";
import { WorktreeCleanup, type WorktreeCleanupDeps } from "./sessions/worktree-cleanup";
import { ClaudeSdkService } from "./setup/claude-sdk";
import { SetupService } from "./setup/setup-service";
import { execLocate, type Locate } from "./setup/tool-lookup";
import { SonarService, type SonarServiceDeps } from "./sonar/service";
import { StorageService, type StorageServiceDeps } from "./storage/storage-service";
import { studioEvalChecks, studioEvalFixes } from "./studio/evals-checks";
import { studioGold } from "./studio/evals-gold";
import { studioMapping } from "./studio/evals-mapping";
import { StudioStore } from "./studio/store";
import { productStudioOn, StudioService } from "./studio/studio-service";
import { recordStudioUsage, studioUsageTotals } from "./studio/usage-ledger";
import { TeamsService, type TeamsServiceDeps } from "./teams/service";
import { notesSources, updateRegistry } from "./updates/registry";
import { type SelfUpdateHost, UpdateService, type Updates } from "./updates/service";
import { UploadStore } from "./uploads";
import { billingFromSetup } from "./usage/billing";
import { UsageService } from "./usage/usage-service";
import { ProviderUtilityService, runnerOneShot, type UtilityService } from "./utility";
import { projectPrompt } from "./voice/local/project-words";
import { SelfvoiceService, type SelfvoiceServiceDeps } from "./voice/local/selfvoice-service";
import { VoiceService } from "./voice/voice-service";
import { WorkbenchService } from "./workbench/workbench-service";
import { remoteWorkspaceFs, type WorkspaceFs, workspaceFsFor } from "./workspace-fs/workspace-fs";

export interface ServicesOptions {
  db: Db;
  store: EventStore;
  settings: SettingsStore;
  paths: HomePaths;
  /** The home runner: provider detection, utility jobs, orchestrator and PMs. */
  runner: RunnerPort;
  /** Routes each session to its own runner (`docs/remote-runners.md` §8); default: `runner`. */
  runners?: RunnerRouter;
  /** Clone URLs and brokered git credentials for sandbox runners (§9); tests inject one. */
  gitBroker?: GitBroker;
  /**
   * Containers for projects whose sessions run in them (`docs/remote-runners.md` §8); made by
   * the server next to its runner hub. Without it every project runs locally.
   */
  sandboxes?: SandboxService;
  secrets: SecretStore;
  exec?: Exec;
  /** Finds claude, codex and gh for the setup checks (tests fake it with `exec`). */
  locate?: Locate;
  /** Picks up PATH changes before a setup re-check (tests that pin PATH pass a no-op). */
  refreshPath?: () => Promise<unknown>;
  utility?: UtilityService;
  /** Default clone location (`~/codefactory-projects`). */
  projectsDir?: string;
  /** User home for provider config roots (`~/.claude`, `~/.codex`). */
  userHome?: string;
  /** How long `ask_user` waits before returning "pending" (default 4 minutes). */
  askUserWaitMs?: number;
  /** Image engines (§12.5); Codex, Gemini and OpenAI with keychain API keys by default. */
  imageEngines?: ImageEngineRegistry;
  /** Cloud voice API base URLs (tests point them at a local stub). */
  voice?: { elevenLabsBaseUrl?: string; openAiBaseUrl?: string };
  /** Selfvoice files and runtime (tests point at fixtures and inject a fake runtime). */
  selfvoice?: Pick<SelfvoiceServiceDeps, "voiceDir" | "platform" | "modelBytes" | "loadRuntime">;
  /** Orchestration seams and timings (§8): GitHub and automation ports, wake debounce. */
  orchestration?: OrchestrationOptions & { github?: GithubPort; automation?: AutomationPort };
  /** GitHub API transport and poll intervals (tests point them at a fake GitHub). */
  github?: Pick<GithubServiceDeps, "fetch" | "baseUrl" | "idleIntervalMs" | "activeIntervalMs">;
  /**
   * Jira (`docs/jira-issue-source.md`): the server's own address, for Atlassian to send the
   * browser back to, and the connection, sign-in and timing seams tests script.
   */
  jira?: Partial<Pick<JiraServiceDeps, "url" | "mcp" | "auth" | "intervalMs">> & {
    serverUrl?: () => string;
  };
  /** Sonar's transport and the git listing its key detection uses (tests point them at fakes). */
  sonar?: Pick<SonarServiceDeps, "fetch" | "exec">;
  /**
   * Teams (`docs/teams-meeting-source.md`): the server's own address, for Microsoft to send the
   * browser back to, and the transport tests script.
   */
  teams?: Pick<TeamsServiceDeps, "fetch"> & { serverUrl?: () => string };
  /** Snyk's and Wiz's transport (tests point it at a fake). */
  security?: Pick<SecurityServiceDeps, "fetch">;
  storage?: Pick<StorageServiceDeps, "now" | "intervalMs" | "initialDelayMs">;
  /** Automation clock, scheduler timings and file rescans (tests). */
  automations?: Pick<
    AutomationServiceDeps,
    "now" | "scheduler" | "templatesDir" | "rescanMs" | "fetch"
  >;
  /** Factory loop timings and its GitHub port (§10.1; tests pass a scripted GitHub). */
  factory?: FactoryOptions & { github?: FactoryGithub };
  /** Site import loop timings (§12.7; tests drive it by hand). */
  contextImports?: ContextImportOptions;
  /** How the hosting process was started and how it restarts into another version (§16). */
  selfUpdate?: SelfUpdateHost;
  /** Update check transport (tests). */
  updates?: { fetch?: typeof fetch; intervalMs?: number };
  /** Worktree cleanup clock and sweep timings (tests). */
  worktreeCleanup?: Pick<WorktreeCleanupDeps, "now" | "intervalMs" | "initialDelayMs">;
  /** Unwatched approvals: how long they wait for the user (tests shorten it). */
  unwatchedApprovals?: Pick<UnwatchedApprovalsDeps, "waitMs" | "now">;
  /** Shorter retry waits (tests). */
  autoRetry?: Pick<AutoRetryDeps, "delaysMs" | "usageMarginMs">;
  log?: (message: string) => void;
}

/** Every application service, wired together. Routes and the realtime hub use these. */
export interface AppServices {
  db: Db;
  store: EventStore;
  settings: SettingsStore;
  paths: HomePaths;
  /** The home runner (global work). Session work goes through `runners.forSession`. */
  runner: RunnerPort;
  /** Which runner serves each session. */
  runners: RunnerRouter;
  /** Execution backends and the sandboxes of projects whose sessions run in containers. */
  sandboxes: SandboxService;
  secrets: SecretStore;
  utility: UtilityService;
  projects: ProjectService;
  /** Re-detects projects' git checkout and GitHub remote (§9): on demand, on start, after turns. */
  redetector: ProjectRedetector;
  sessionRepo: SessionRepo;
  sessions: SessionService;
  /** The queued-message tray: list, edit, delete and send-now. */
  queue: QueueService;
  lifecycle: SessionLifecycle;
  recovery: SessionRecovery;
  questions: QuestionBroker;
  mcpTokens: McpTokenStore;
  /** CodeFactory's tool registry (§8.3), exposed over MCP and to API handlers. */
  tools: ToolRegistry;
  workbench: WorkbenchService;
  inbox: InboxService;
  /** Settles failed runs whose work moved on (§11.1), at startup and as work changes. */
  inboxSettler: RunFailedSettler;
  artifacts: ArtifactService;
  /** Attachments uploaded in the app before the message that sends them. */
  uploads: UploadStore;
  /** Session browsers in the runner (§12.2), for the panel and the agent tools. */
  browser: BrowserService;
  /** `generate_image` engines, caps and the settings test (§12.5). */
  images: ImageService;
  /** Optional cloud text to speech and transcription (§11.3). */
  voice: VoiceService;
  /** Selfvoice: English dictation with the speech runtime that ships inside CodeFactory (§11.3). */
  selfvoice: SelfvoiceService;
  /** Update checks and one-click self-update (§16). */
  updates: Updates;
  setup: SetupService;
  /** Claude Code support: the Claude Agent SDK, installed on demand (§14). */
  claudeSdk: ClaudeSdkService;
  configFiles: ConfigFiles;
  /** Provider memory, skills, subagents and MCP servers (§12.4). */
  agentConfig: AgentConfigService;
  /** Orchestrator and PM sessions, digests, notices, conflicts (§8). */
  orchestration: OrchestrationService;
  /** GitHub connection, issue/PR sync, PRs and evidence (§9). */
  github: GithubService;
  /** Usage and cost reports, budgets and rate limits (§12.6). */
  usage: UsageService;
  /** Automations: definitions, scheduler, runs and issue triage (§10). */
  automations: AutomationService;
  /** Autonomy modes and the dark-factory loop (§10.1). */
  factory: FactoryService;
  /** Each project's context library: its documents, briefs' context and the agents' reads (§12.7). */
  context: ContextService;
  /** Context documents an import proposed, until a person approves or rejects them (§12.7). */
  contextDrafts: ContextDrafts;
  /** Site imports: the staged pipeline that writes and checks those drafts (§12.7). */
  contextImports: ContextImportService;
  /** Requirements briefs (§12.9): sources, the analyst, decisions and approval. */
  briefs: BriefService;
  /** A brief's analyst session: what it reads and submits. */
  briefAnalyst: BriefAnalystTools;
  /** A brief's work breakdown, its issues on GitHub or in Jira, and progress. */
  briefWork: BriefWork;
  /** Product Studio (off unless `CODEFACTORY_PRODUCT_STUDIO=1`): vision, sources, scans, backlog. */
  studio: StudioService;
  /** Evals of the agent steps' saved results (Product Studio's checks for now). */
  evals: EvalsService;
  groundTruth: GroundTruthService;
  groundTruthSurveys: GroundTruthSurveys;
  /** Session archive and worktree cleanup (§9). */
  worktreeCleanup: WorktreeCleanup;
  /** Free disk space and the finished worktrees a person may clean up (§9). */
  disk: DiskService;
  /** Denies approvals nobody is there to answer, so unattended work never waits forever. */
  unwatchedApprovals: UnwatchedApprovals;
  /** Images made with a provider's own tools: stored as artifacts and shown inline. */
  generatedImages: GeneratedImages;
  /** CI failures, requested changes and conflicts sent to user-started sessions' agents (§9). */
  prFeedback: PrFeedbackService;
  triageOnClose: TriageOnClose;
  archiveOnMerge: ArchiveOnMerge;
  mergeOverlap: MergeOverlap;
  /** The `pr` gates, diff rules and allowances of sessions' pull requests (§9). */
  prGates: PrGatesService;
  /** Jira: the sign-in to Atlassian and linked projects' tasks (`docs/jira-issue-source.md`). */
  jira: JiraService;
  /** Sonar: the connection, pull requests' quality gate details and key detection (`docs/sonar.md`). */
  sonar: SonarService;
  /** Teams: the Microsoft sign-in and meetings read into briefs (`docs/teams-meeting-source.md`). */
  teams: TeamsService;
  /** Snyk and Wiz: the connections, a project's open security issues and fixing them (`docs/security-issues.md`). */
  security: SecurityService;
  /** Settings › Storage: the database's size and its cleanup (`docs/storage.md`). */
  storage: StorageService;
  /** Continues agent sessions after transient failures and usage limits. */
  autoRetry: AutoRetry;
  /** Provider failover for agent sessions: which providers are down, and the checks. */
  providerHealth: ProviderHealth;
  /** Reloads a rejected gateway key, and hands sessions off between Claude and Copilot. */
  agentFailover: AgentFailover;
  /** "Keep going until checks pass": runs a session's frozen checks after each turn (§9). */
  checksLoop: ChecksLoop;
  /** Hides CodeFactory's conversations from providers' own apps (Settings → Providers). */
  providerHistory: ProviderHistoryService;
  userHome: string;
  /** A session's files, on the server's disk or its runner's (`docs/remote-runners.md` §10). */
  workspaceFs(session: Session): WorkspaceFs;
}

export function createServices(opts: ServicesOptions): AppServices {
  const exec = opts.exec ?? runTool;
  const userHome = opts.userHome ?? homedir();
  const runners = opts.runners ?? singleRunner(opts.runner);
  const sandboxes = opts.sandboxes ?? noSandboxes(opts.db, opts.runner);
  const utility =
    opts.utility ??
    new ProviderUtilityService({
      settings: () => opts.settings.get(),
      oneShot: runnerOneShot(opts.runner),
      gateway: (providerId) =>
        resolveGateway(providerId, {
          settings: () => opts.settings.get().gateway,
          secrets: opts.secrets,
          providers: () => opts.runner.providers(),
        }),
      isDown: (providerId) => providerHealth.isDown(providerId),
      onLimited: (providerId, message) => {
        if (providerHealth.enabled()) providerHealth.markDown(providerId, "limit", message);
      },
    });
  const gatewayFor = (providerId: string) =>
    resolveGateway(providerId, {
      settings: () => opts.settings.get().gateway,
      secrets: opts.secrets,
      providers: () => opts.runner.providers(),
    });
  const rejectedKeys = new RejectedKeys(gatewayFor);
  // Provider failover, under "Switch provider automatically when a limit is hit": nothing runs
  // until a provider fails, and its checks send no prompt.
  const providerHealth = new ProviderHealth({
    enabled: () => opts.settings.get().providers.autoSwitchOnLimit,
    check: failoverCheck({
      gateway: gatewayFor,
      rejectedKey: (provider) => rejectedKeys.get(provider),
      runner: opts.runner,
    }),
    probe: limitProbe(gatewayFor),
    file: join(opts.paths.home, "provider-health.json"),
    log: opts.log,
  });
  const projects = new ProjectService({
    db: opts.db,
    store: opts.store,
    exec,
    projectsDir: opts.projectsDir ?? join(userHome, "codefactory-projects"),
    home: opts.paths.home,
  });
  const sessionRepo = new SessionRepo(opts.db, opts.store);
  const context = new ContextService({
    projects,
    stats: new ContextStatsStore(opts.db),
    similarity: createSimilarityScorer({ onError: opts.log }),
    now: opts.factory?.now,
    log: opts.log,
  });
  const uploads = new UploadStore(opts.paths.uploads);
  const artifacts = new ArtifactService(opts.db, opts.store, opts.paths.artifacts, uploads);
  const outbox = new Outbox(opts.db, opts.store);
  const mcpTokens = new McpTokenStore(opts.db);
  const questions = new QuestionBroker({
    db: opts.db,
    store: opts.store,
    waitMs: opts.askUserWaitMs,
    sendMessage: () => async (sessionId, text, by) => {
      const input = by === "pm" ? messageFrom("pm", text) : { text, attachments: [] };
      await sessions?.send(sessionId, { input, whenBusy: "queue" }, by);
    },
  });
  let sessions: SessionService | undefined;
  const inbox = new InboxService(opts.db, opts.store, () => (sessionId, requestId, response) => {
    if (!sessions) throw new Error("Session service not ready");
    return sessions.respond(sessionId, { requestId, response });
  });
  // Runners that don't share this disk clone the project and get git credentials per operation
  // (§9.2). The token is read when an operation needs it, from the GitHub connection below.
  const gitBroker =
    opts.gitBroker ??
    createGitBroker({ exec, token: async () => (await github.auth.token())?.value ?? null });
  const launcher = new SessionLauncher({
    repo: sessionRepo,
    // A role's tool names, so its agent's policy knows CodeFactory's tools however it titles them.
    toolNames: (role) => allTools.filter((t) => t.roles.includes(role)).map((t) => t.name),
    projects,
    runner: opts.runner,
    runners,
    inbox,
    home: opts.paths.home,
    artifacts,
    worktreesDir: opts.paths.worktrees,
    orchestratorDir: opts.paths.orchestrator,
    tokens: mcpTokens,
    git: gitBroker,
    sandboxes,
    tokenSaver: () => opts.settings.get().tokenSaver,
    gateway: (providerId) =>
      resolveGateway(providerId, {
        settings: () => opts.settings.get().gateway,
        secrets: opts.secrets,
        providers: () => opts.runner.providers(),
      }),
    contextNote: (project) => contextNote(project, context.docs(project.id).length),
    log: opts.log,
  });
  // Before the session service: a start in a project the start-up check hasn't reached checks it.
  const redetector = new ProjectRedetector({
    projects,
    store: opts.store,
    repo: sessionRepo,
    onGithubChanged: (projectId) => github.sync.soon(projectId, { now: true }),
    log: opts.log,
  });
  sessions = new SessionService({
    repo: sessionRepo,
    projects,
    runner: opts.runner,
    runners,
    inbox,
    artifacts,
    settings: opts.settings,
    launcher,
    outbox,
    questions,
    tokens: mcpTokens,
    utility,
    sandboxes,
    projectChecks: redetector,
    failover: providerHealth,
    context,
  });
  // Provider failover acts first on an agent session's failure; the automatic retry leaves a
  // session it took alone, and gets back the ones it can't help.
  let autoRetryRef: AutoRetry | undefined;
  const agentFailover = new AgentFailover({
    store: opts.store,
    repo: sessionRepo,
    health: providerHealth,
    runnerFor: (id) => runners.forSession(id),
    usesGateway: async (provider) => (await gatewayFor(provider)) !== undefined,
    keyRejected: (provider) => rejectedKeys.remember(provider),
    send: (id, input) => sessions.send(id, { input, whenBusy: "queue" }, "codefactory"),
    handoff: (id, req) => sessions.handoff(id, req),
    review: (id, req) => sessions.review(id, req),
    // Any status: a person may have reopened the stopped session before messages were passed on.
    continuation: (session) =>
      failoverContinuation(sessionRepo, { ...session, status: "stopped" }, (p) =>
        providerHealth.isDown(p),
      ),
    lastRequest: (session) =>
      unansweredRequest(
        sessionRepo.rootItems(session, ["user_message", "assistant_message", "error"], 20),
      )?.input ?? null,
    release: (id) => autoRetryRef?.evaluate(id),
    log: opts.log,
  });
  const autoRetry = new AutoRetry({
    db: opts.db,
    store: opts.store,
    repo: sessionRepo,
    inbox,
    settings: () => opts.settings.get(),
    send: (id, input) => sessions.send(id, { input, whenBusy: "queue" }, "codefactory"),
    skip: (id) => agentFailover.isTaken(id),
    onGaveUp: (id, threadId, turnId, error) => agentFailover.onGaveUp(id, threadId, turnId, error),
    ...opts.autoRetry,
    log: opts.log,
  });
  autoRetryRef = autoRetry;
  const checksLoop = new ChecksLoop({
    db: opts.db,
    store: opts.store,
    repo: sessionRepo,
    project: (id) => {
      try {
        return projects.get(id);
      } catch {
        return undefined;
      }
    },
    runnerOf: (id) => runners.forSession(id),
    send: (id, input) => sessions.send(id, { input, whenBusy: "queue" }, "codefactory"),
    hasPendingMessage: (id) => sessions.hasOutbox(id) || sessions.isDelivering(id),
    // The factory owns its builders' work: no gates run while one isn't changing code yet.
    runsAfterTurn: (session) => factory.gatesRunAfterTurn(session),
    // And reads which failing gates fail on the default branch too: for its builders, and for
    // sessions a person started where its guard reaches (`guard-state.ts`).
    baseline: (session, failing) => factory.gateBaseline(session, failing),
    // A passing run lets an open "fails on the default branch" item look at the branch again.
    afterPass: (session) => factory.recheckGateRed(session),
    // At the round cap a factory builder gets one more round on the next tier up (§15.4).
    escalate: (session) => factory.escalateAtCap(session),
    // Checks that fail the same way two rounds in a row end the rounds early.
    stopOnRepeat: () => opts.settings.get().sessions.stopOnRepeatedFailure,
    // A session that stops with checks still failing is reported there (never a factory one).
    inbox,
    log: opts.log,
  });
  sessions.setCheckRuns(checksLoop);
  const queue = new QueueService({
    outbox,
    repo: sessionRepo,
    sessions,
    artifacts,
    providers: (sessionId) => runners.forSession(sessionId).providers(),
  });
  const lifecycle = new SessionLifecycle({
    db: opts.db,
    store: opts.store,
    repo: sessionRepo,
    sessions,
    settings: opts.settings,
    utility,
    tokens: mcpTokens,
    log: opts.log,
  });
  const github = new GithubService({
    db: opts.db,
    store: opts.store,
    projects,
    repo: sessionRepo,
    runner: opts.runner,
    runners,
    artifacts,
    inbox,
    exec,
    secrets: opts.secrets,
    home: opts.paths.home,
    git: gitBroker,
    ...opts.github,
    log: opts.log,
  });
  // The factory and issue triage share it, so both trust the same issue authors.
  const factoryGithub = opts.factory?.github ?? new GithubFactoryPort(github);
  // The patches of sessions' pull requests, per head (the diff rules read them once).
  const prPatchSets = new Map<string, PatchSet>();
  const trustedAuthors = projectTrustedAuthors(projects);
  const setup = new SetupService({
    exec,
    settings: opts.settings,
    // Tests that bring their own `exec` fake every CLI; the look-up goes through it too.
    locate: opts.locate ?? (opts.exec ? execLocate(opts.exec) : undefined),
    refreshPath: opts.refreshPath,
    userHome,
    // After an install or a login is re-checked, the runner's model lists follow.
    onChecked: () => redetectProviders(opts.runner, opts.log),
  });
  const claudeSdk = new ClaudeSdkService({ depsDir: opts.paths.deps, log: opts.log });
  const selfvoice = new SelfvoiceService({ ...opts.selfvoice, log: opts.log });
  const automations = new AutomationService({
    db: opts.db,
    store: opts.store,
    settings: opts.settings,
    projects,
    sessions,
    repo: sessionRepo,
    inbox,
    orchestration: () => services.orchestration,
    github: factoryGithub,
    security: () => services.security,
    home: opts.paths.home,
    archiveSession: (id) => worktreeCleanup.archive(id),
    ...opts.automations,
    log: opts.log,
  });
  const usage = new UsageService({
    db: opts.db,
    store: opts.store,
    settingsFile: join(opts.paths.home, "usage-settings.json"),
    billing: async () => (setup.lastStatus ? billingFromSetup(setup.lastStatus) : {}),
    providerName: (id) => opts.runner.providers().find((p) => p.id === id)?.displayName ?? id,
    log: opts.log,
  });
  const orchestration = new OrchestrationService({
    db: opts.db,
    store: opts.store,
    repo: sessionRepo,
    sessions,
    projects,
    inbox,
    settings: opts.settings,
    runner: opts.runner,
    artifacts,
    github: opts.orchestration?.github ?? new GithubServicePort(github),
    trustedAuthors,
    automation: opts.orchestration?.automation ?? automations,
    timezone: () => usage.timezone(),
    // The factory is created below; a role's fallback and the digest ask it when needed.
    providerLimits: providerHealth,
    readyProviders: async () =>
      (await factory.providerChoices()).flatMap((c) => (c.runnable ? [c.id] : [])),
    factoryLoop: (projectId) => factory.loopSummary(projectId),
    options: opts.orchestration,
    log: opts.log,
  });
  const providerHistory = new ProviderHistoryService({ db: opts.db, runner: opts.runner, runners });
  const worktreeCleanup = new WorktreeCleanup({
    repo: sessionRepo,
    projects,
    runner: opts.runner,
    runners,
    store: opts.store,
    settings: () => opts.settings.get(),
    stopSession: (id) => (sessions as SessionService).stop(id),
    liveTokenSessions: () => mcpTokens.liveSessionIds(),
    sandboxes,
    inbox,
    ...opts.worktreeCleanup,
    log: opts.log,
  });
  // Settings › Storage (`docs/storage.md`): the database's size and the cleanup.
  const storage = new StorageService({
    db: opts.db.$client,
    file: opts.paths.db,
    backupDir: join(opts.paths.backups, "database"),
    resultFile: join(opts.paths.home, "storage-cleanup.json"),
    settings: () => opts.settings.get().storage,
    ...opts.storage,
    log: opts.log,
  });
  // Sonar (`docs/sonar.md`): read-only details of a failed Sonar check, for the PR panel and agents.
  const sonar = new SonarService({
    settings: () => opts.settings.get().sonar,
    secrets: opts.secrets,
    projects,
    pr: async (projectId, number) => {
      try {
        return await github.getPrStatus(projectId, number, { cached: true });
      } catch {
        return null;
      }
    },
    ...opts.sonar,
  });
  // Which findings a fix holds, for the factory, automations and the Security tab, from one list.
  const findingClaims = new FindingClaims({ db: opts.db, store: opts.store, repo: sessionRepo });
  // Snyk and Wiz (`docs/security-issues.md`): a project's open security issues, and fixing them.
  const security = new SecurityService({
    settings: () => opts.settings.get(),
    secrets: opts.secrets,
    projects,
    startSession: (req) => sessions.start(req),
    claims: (projectId) => findingClaims.list(projectId),
    reports: new DbSecurityReportStore(opts.db),
    recordFixFindings: (sessionId, findings) =>
      sessionRepo.setStartMeta(sessionId, (meta) => ({
        ...(meta ?? {
          workspaceMode: "worktree",
          workspaceFallback: null,
          forced: null,
          queuedBehind: [],
        }),
        securityFindings: findings,
      })),
    // Reset: the factory's batches (made below, used only once a person presses it), then the
    // automation runs and fix sessions.
    release: [
      (projectId) => factory.releaseFindings(projectId),
      (projectId) => findingClaims.release(projectId),
    ],
    ...opts.security,
  });
  // Jira (`docs/jira-issue-source.md`): before the factory, which takes in the person's tasks.
  const jira = new JiraService({
    db: opts.db,
    store: opts.store,
    secrets: opts.secrets,
    projects,
    callbackUrl: () => `${opts.jira?.serverUrl?.() ?? "http://127.0.0.1"}/api/jira/callback`,
    url: opts.jira?.url,
    mcp: opts.jira?.mcp,
    auth: opts.jira?.auth,
    intervalMs: opts.jira?.intervalMs,
    // Triage from Jira, for projects outside the factory modes (`triage-jira.ts`).
    onSynced: (projectId, tasks, me) =>
      automations.triage.jiraTasks(projects.get(projectId), tasks, me),
    log: opts.log,
  });
  const factory = new FactoryService({
    db: opts.db,
    jira: {
      tasks: (projectId) => jira.tasks(projectId),
      me: () => jira.me(),
      healthy: (projectId) => jira.healthy(projectId),
    },
    sonarDetails: async (projectId, number) => {
      const pr = await sonar.prOf(projectId, number);
      return pr ? sonar.feedbackText(pr) : null;
    },
    // Only the tool the factory takes work from is read, cached for a few minutes so a tick
    // doesn't call it each time; Check now reads it fresh.
    security: {
      read: (projectId, source, opts) => security.source(projectId, source, opts),
      claims: (projectId) => security.claims(projectId),
    },
    // Made below; read only when the loop runs.
    studio: {
      // Switched off, Studio's backlog is never read.
      takeAccepted: async (projectId, most) => {
        if (studio.enabled()) await studio.handoffWork.takeAccepted(projectId, most);
      },
    },
    store: opts.store,
    projects,
    repo: sessionRepo,
    sessions,
    runner: opts.runner,
    runners,
    usage,
    inbox,
    notify: (draft, wake) => orchestration.notify(draft, wake),
    settings: opts.settings,
    exec,
    github: factoryGithub,
    complete: (job, system, prompt) => utility.complete(job, system, prompt),
    archiveSession: (id) => worktreeCleanup.archive(id),
    checkRuns: checksLoop,
    // Under the failover switch: a factory session's rejected key is reloaded once
    // (`AgentFailover`), and work held by a provider that can't run moves to one that can.
    failover: {
      enabled: () => opts.settings.get().providers.autoSwitchOnLimit,
      busy: (id) => agentFailover.isTaken(id),
      signinFailed: (provider, message) => {
        if (!providerHealth.enabled()) return;
        void gatewayFor(provider)
          .then((gateway) => providerHealth.markDown(provider, gateway ? "key" : "signin", message))
          .catch(() => undefined);
      },
      limits: providerHealth,
    },
    contextBlock: (item) => {
      const { plan, total } = context.planForBrief(item.projectId, {
        text: itemContextText(item),
        workType: item.type,
      });
      return contextBlock(plan, total);
    },
    contextSlugs: (projectId) => context.docs(projectId).map((d) => d.slug),
    options: opts.factory,
    log: opts.log,
  });
  // A provider failover found working again takes new factory work at once.
  providerHealth.onUp((provider) => factory.ctx.sessions.providerWorks(provider));
  const unwatchedApprovals = new UnwatchedApprovals({
    store: opts.store,
    repo: sessionRepo,
    projects,
    inbox,
    respond: (id, req) => (sessions as SessionService).respond(id, req),
    ...opts.unwatchedApprovals,
    log: opts.log,
  });
  const browser = new BrowserService({
    runner: opts.runner,
    runners,
    repo: sessionRepo,
  });
  // The import reads a draft's check and the drafts read the import's: each asks when needed.
  const contextDrafts: ContextDrafts = new ContextDrafts({
    projects,
    library: context,
    checks: (projectId) => contextImports.draftChecks(projectId),
    onDecided: (projectId, slug, decision) => {
      contextImports.draftDecided(projectId, slug, decision);
      groundTruthSurveys.refreshInbox(projectId);
    },
    log: opts.log,
  });
  const contextImports: ContextImportService = new ContextImportService({
    store: new ContextImportStore(opts.db, opts.store),
    files: new ImportFiles(opts.paths.contextImports),
    repo: sessionRepo,
    sessions,
    turnsOf: (ids) => usage.turnsOf(ids),
    inbox,
    drafts: contextDrafts,
    librarySlugs: (projectId) => context.docs(projectId).map((d) => d.slug),
    readPage: browserPageReader(browser),
    providers: () => opts.runner.providers(),
    configuredProvider: (projectId) =>
      sessions.configuredProvider("agent", projectDefaultProvider(projects.get(projectId))),
    providerReady: (providerId) => factory.providerRunnableNow(providerId),
    archive: (id) => worktreeCleanup.archive(id),
    subscribe: (listener) => opts.store.subscribe(listener),
    assertProject: (projectId) => void projects.get(projectId),
    now: opts.factory?.now ?? (() => new Date()),
    options: opts.contextImports,
    log: opts.log,
  });
  const groundTruthStore = new GroundTruthStore(opts.db, opts.store);
  const groundTruth: GroundTruthService = new GroundTruthService({
    store: groundTruthStore,
    projects,
    events: opts.store,
    exec,
    draftSlugs: (projectId) => contextDrafts.list(projectId).drafts.map((d) => d.slug),
    onEnteredFactory: (projectId) => void groundTruthSurveys.firstTime(projectId),
    log: opts.log,
  });
  const groundTruthSurveys: GroundTruthSurveys = new GroundTruthSurveys({
    store: groundTruthStore,
    groundTruth,
    projects,
    repo: sessionRepo,
    sessions,
    drafts: contextDrafts,
    inbox,
    subscribe: (listener) => opts.store.subscribe(listener),
    providers: () => opts.runner.providers(),
    configuredProvider: (projectId) =>
      sessions.configuredProvider("agent", projectDefaultProvider(projects.get(projectId))),
    providerReady: (providerId) => factory.providerRunnableNow(providerId),
    log: opts.log,
  });
  const briefStore = new BriefStore(opts.db, opts.store);
  const briefFiles = new BriefFiles(opts.paths.requirements);
  const briefNow = opts.factory?.now ?? (() => new Date());
  const teams = new TeamsService({
    secrets: opts.secrets,
    settings: () => opts.settings.get().teams,
    serverUrl: () => opts.teams?.serverUrl?.() ?? "http://localhost",
    fetch: opts.teams?.fetch,
    // SharePoint files are read for Product Studio's sources, so the sign-in asks only then.
    files: () => productStudioOn(),
  });
  const briefs = new BriefService({
    store: briefStore,
    files: briefFiles,
    projects,
    repo: sessionRepo,
    sessions,
    providers: () => opts.runner.providers(),
    configuredProvider: (projectId) =>
      sessions.configuredProvider("agent", projectDefaultProvider(projects.get(projectId))),
    providerReady: (providerId) => factory.providerRunnableNow(providerId),
    readers: {
      teams: (joinUrl) => teams.readMeeting(joinUrl),
      teamsChat: (chatId, lastDays) => teams.readChat(chatId, lastDays),
      confluence: (url) => jira.readConfluencePage(url),
      sharepoint: (url) => teams.readSharePoint(url),
    },
    now: briefNow,
    log: opts.log,
  });
  const briefAnalyst = new BriefAnalystTools({
    store: briefStore,
    files: briefFiles,
    briefs,
    repo: sessionRepo,
    now: briefNow,
  });
  const briefWork = new BriefWork({
    briefs,
    projects,
    github: {
      createIssue: (projectId, req) => github.createIssue(projectId, req),
      issues: (projectId) => github.data.issues(projectId, "all", 1_000),
      prs: (projectId) => github.data.prs(projectId, "all", 500),
    },
    jira: {
      createIssue: (projectId, issue) => jira.createIssue(projectId, issue),
      tasks: (projectId) => jira.tasks(projectId),
    },
    now: briefNow,
    log: opts.log,
  });
  const studio = new StudioService({
    store: new StudioStore(opts.db, opts.store, opts.paths.studioWork),
    project: (projectId) => projects.get(projectId),
    complete: (job, system, prompt, o) => utility.complete(job, system, prompt, o),
    isDown: (providerId) => providerHealth.isDown(providerId),
    models: () => opts.settings.get().studioModels,
    recordUsage: (projectId, job, u) => recordStudioUsage(opts.db, projectId, job, u, new Date()),
    usageTotals: (projectId) => studioUsageTotals(opts.db, projectId, new Date()),
    readers: {
      teams: (joinUrl) => teams.readMeeting(joinUrl),
      teamsChat: (chatId, lastDays) => teams.readChat(chatId, lastDays),
      confluence: (url) => jira.readConfluencePage(url),
      sharepoint: (url) => teams.readSharePoint(url),
    },
    sourceFiles: new BriefFiles(opts.paths.studioSources),
    legacyClones: opts.paths.studioLegacy,
    clone: async (url, dest) => {
      mkdirSync(dirname(dest), { recursive: true });
      const result = await exec("git", ["clone", "--depth", "1", "--", url, dest], {
        timeoutMs: 15 * 60_000,
        cwd: dirname(dest),
      });
      if (result.notFound) throw new ServiceError(503, "git_missing", "git is not installed");
      if (result.code !== 0) {
        const detail = redactUrls(result.stderr.trim().split("\n").slice(-2).join("\n"));
        throw new ServiceError(502, "clone_failed", detail || "git clone failed");
      }
    },
    factory: {
      // A handed story goes straight into the factory's queue, already typed.
      createItem: (projectId, draft) =>
        factory.data.createItem({
          projectId,
          workKey: draft.workKey,
          title: draft.title,
          summary: draft.summary,
          source: "studio",
          stage: "backlog",
          acceptanceCriteria: draft.acceptanceCriteria,
          score: draft.score,
          type: draft.type,
          classification: {
            type: draft.type,
            confidence: "high",
            rationale: "Accepted in Product Studio and handed over as this type.",
            by: "user",
            at: new Date().toISOString(),
          },
          trust: "trusted",
          note: "Handed over from Product Studio",
        }),
      factoryItems: (projectId) => factory.data.items(projectId),
      jira: {
        linked: (projectId) => {
          const link = projects.get(projectId).jira;
          return link ? `${link.projectKey} on ${link.site}` : null;
        },
        createIssue: (projectId, issue) => jira.createIssue(projectId, issue),
      },
    },
    log: opts.log,
  });
  const services: AppServices = {
    db: opts.db,
    store: opts.store,
    settings: opts.settings,
    paths: opts.paths,
    runner: opts.runner,
    runners,
    sandboxes,
    secrets: opts.secrets,
    utility,
    projects,
    redetector,
    sessionRepo,
    sessions,
    queue,
    lifecycle,
    recovery: new SessionRecovery({
      repo: sessionRepo,
      sessions,
      launcher,
      runner: opts.runner,
      runners,
      sweepVendorHistory: (runner, skip) => providerHistory.sweep(runner, skip),
      log: opts.log,
    }),
    inbox,
    inboxSettler: new RunFailedSettler({
      store: opts.store,
      repo: sessionRepo,
      inbox,
      factoryItems: (projectId) => factory.data.items(projectId),
      log: opts.log,
    }),
    artifacts,
    uploads,
    briefs,
    briefAnalyst,
    briefWork,
    studio,
    evals: new EvalsService({
      dir: opts.paths.evals,
      checks: (projectId) => studioEvalChecks(studio, projectId),
      summarise: (projectId, wrong) => studioEvalFixes(studio, projectId, wrong),
      gold: studioGold(studio),
      mapping: studioMapping(studio),
      log: opts.log,
    }),
    browser,
    updates: createUpdates(opts),
    images: new ImageService({
      registry: opts.imageEngines ?? defaultImageEngines(opts.secrets),
      settings: opts.settings,
      artifacts,
      repo: sessionRepo,
      usageFile: join(opts.paths.home, "image-usage.json"),
      onUsageReset: (reset) =>
        reportFileReset(reset, FILE_RESET_NOTICES.imageUsage, { store: opts.store, log: opts.log }),
      generatedDir: join(opts.paths.home, "generated"),
      remoteWorkspace: (session) => remoteWorkspaceFs({ runner: opts.runner, runners }, session),
      log: opts.log,
    }),
    voice: new VoiceService({
      secrets: opts.secrets,
      settings: opts.settings,
      local: selfvoice,
      projectWords: ({ projectId, sessionId }) => {
        const id = projectId ?? (sessionId ? sessionRepo.find(sessionId)?.session.projectId : null);
        if (!id) return undefined;
        try {
          return projectPrompt(projects.get(id));
        } catch {
          return undefined;
        }
      },
      ...opts.voice,
    }),
    selfvoice,
    setup,
    claudeSdk,
    usage,
    factory,
    context,
    contextDrafts,
    contextImports,
    groundTruth,
    groundTruthSurveys,
    worktreeCleanup,
    disk: new DiskService({
      worktreesDir: opts.paths.worktrees,
      home: opts.paths.home,
      sessions: () => sessionRepo.list({}),
      settings: () => opts.settings.get().worktrees,
      archive: (id) => worktreeCleanup.archive(id),
    }),
    unwatchedApprovals,
    generatedImages: new GeneratedImages({
      db: opts.db,
      store: opts.store,
      repo: sessionRepo,
      artifacts,
      runner: opts.runner,
      runners,
      log: opts.log,
    }),
    prFeedback: new PrFeedbackService({
      store: opts.store,
      repo: sessionRepo,
      settings: () => opts.settings.get(),
      send: (id, input) => sessions.send(id, { input, whenBusy: "queue" }, "codefactory"),
      trustedAuthors,
      sonarDetails: (pr) => sonar.feedbackText(pr),
      log: opts.log,
    }),
    triageOnClose: new TriageOnClose({
      store: opts.store,
      inbox,
      settings: () => opts.settings.get(),
      issue: (projectId, number) => github.data.issue(projectId, number),
      log: opts.log,
    }),
    archiveOnMerge: new ArchiveOnMerge({
      store: opts.store,
      repo: sessionRepo,
      settings: () => opts.settings.get(),
      archive: (id) => worktreeCleanup.archive(id),
      log: opts.log,
    }),
    mergeOverlap: new MergeOverlap({
      store: opts.store,
      repo: sessionRepo,
      settings: () => opts.settings.get(),
      prPaths: (pr) => github.prTouchedPaths(pr),
      steer: (id, input) => sessions.steer(id, input),
      log: opts.log,
    }),
    jira,
    sonar,
    teams,
    security,
    storage,
    prGates: new PrGatesService({
      store: opts.store,
      records: new PrGateStore(opts.db, opts.store),
      repo: sessionRepo,
      inbox,
      project: (id) => {
        try {
          return projects.get(id);
        } catch {
          return undefined;
        }
      },
      pr: (projectId, number) => github.data.pr(projectId, number),
      // Against the pull request's own base, pinned to the head: provably that head's lines.
      patches: (pr, head) => patchesAt(github, pr.projectId, pr.baseBranch, head, prPatchSets),
      runnerOf: (id) => runners.forSession(id),
      // The same guard the checks loop asks: red on the default branch too isn't the session's.
      onBase: async (_project, session, failing) =>
        (await factory.gateBaseline(session, failing))?.onBase ?? [],
      // Also while a review is at work in its folder: its gates wait, like its turns.
      busy: (id) =>
        checksLoop.isRunning(id) ||
        sessions.hasOutbox(id) ||
        sessions.isDelivering(id) ||
        reviewsHolding(sessionRepo, sessionRepo.get(id)).length > 0,
      send: (id, input) => sessions.send(id, { input, whenBusy: "queue" }, "codefactory"),
      // The default review of a session's pull request, once its gates passed (§9).
      review: {
        providers: (id) => runners.forSession(id).providers(),
        runnable: (provider) => factory.providerRunnable(provider).runnable,
        review: (id, req, origin) => sessions.review(id, req, origin),
        stop: (id) => sessions.stop(id),
      },
      log: opts.log,
    }),
    providerHistory,
    checksLoop,
    autoRetry,
    providerHealth,
    agentFailover,
    configFiles: new ConfigFiles({
      projects,
      home: userHome,
      backupDir: join(opts.paths.backups, "files"),
    }),
    agentConfig: new AgentConfigService({
      home: userHome,
      projects,
      repo: sessionRepo,
      backupDir: join(opts.paths.backups, "agent-config"),
      disabledHooksFile: opts.paths.disabledHooks,
      // The proxy the session's own runner gave its agent; MCP tests stay on the home runner.
      mcpProxyUrl: (sessionId) => runners.forSession(sessionId).mcpProxyUrl(),
      runner: opts.runner,
      reportedCommands: (sessionId) => reportedCommands(opts.db, sessionId),
      reportedLoaded: (sessionId) => reportedLoaded(opts.db, sessionId),
      isRemote: (sessionId) => isRemoteRunner(runners.forSession(sessionId)),
    }),
    github,
    orchestration,
    automations,
    userHome,
    questions,
    mcpTokens,
    workbench: new WorkbenchService({
      db: opts.db,
      repo: sessionRepo,
      runner: opts.runner,
      runners,
      projects,
      git: gitBroker,
    }),
    tools: undefined as unknown as ToolRegistry,
    workspaceFs: (session) =>
      workspaceFsFor({ runner: opts.runner, runners, home: opts.paths.home }, session),
  };
  services.tools = new ToolRegistry(
    allTools,
    services,
    opts.log,
    (s, caller) => importToolLimit(s, caller) ?? briefToolLimit(s, caller),
  );
  // A person's merge asks the session gates first (the factory's own merge opts out).
  github.setMergeGate((prId, req) => services.prGates.checkMerge(prId, req));
  return services;
}

/** The built-in image engines, reading Gemini and OpenAI keys from the OS keychain. */
function defaultImageEngines(secrets: SecretStore): ImageEngineRegistry {
  const key = (name: "gemini.apiKey" | "openai.apiKey") => async () =>
    (await secrets.get(name)) ?? undefined;
  return createImageEngineRegistry({
    gemini: { apiKey: key("gemini.apiKey") },
    openai: { apiKey: key("openai.apiKey") },
  });
}

/** npm self-update for `codefactory`. */
function createUpdates(opts: ServicesOptions): Updates {
  const common = {
    mode: () => opts.settings.get().updates.mode,
    checksDisabled: process.env.CODEFACTORY_UPDATE_CHECK === "0",
    notes: notesSources(),
    fetch: opts.updates?.fetch,
    intervalMs: opts.updates?.intervalMs,
    log: opts.log,
  };
  return new UpdateService({
    ...common,
    selfUpdateDisabled: INTERNAL_BUILD,
    home: opts.paths.home,
    host: opts.selfUpdate,
    registry: updateRegistry(),
  });
}
