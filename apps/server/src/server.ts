import { rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  ACTIVE_SESSION_STATUSES,
  CODEFACTORY_VERSION,
  HOME_RUNNER_ID,
  type ServerLock,
  TerminalQuery,
} from "@codefactory/contracts";
import { ImageEngineRegistry } from "@codefactory/providers";
import { createAdaptorServer, upgradeWebSocket } from "@hono/node-server";
import { Hono } from "hono";
import { WebSocketServer } from "ws";
import { contentSecurityPolicy } from "./content-security";
import { type Database, openDatabase } from "./db/client";
import { findRunnerRecord } from "./events/runner-projection";
import { EventStore } from "./events/store";
import { readClaudeSettings } from "./execution/agents/detect";
import { SandboxAgentsService } from "./execution/agents/service";
import type { ExecutionBackend } from "./execution/backend";
import { DockerBackend } from "./execution/docker/backend";
import { SandboxPool } from "./execution/pool";
import { SandboxService } from "./execution/sandboxes";
import { SandboxTrustService } from "./execution/trust/service";
import { writeJsonFile } from "./json-file";
import { createMcpHandler } from "./mcp/endpoint";
import { ensureHome, type HomePaths } from "./paths";
import { mountBrowserSockets } from "./realtime/browser-routes";
import { WsHub } from "./realtime/hub";
import { TerminalBridge } from "./realtime/terminals";
import { createApi } from "./routes/api";
import { findWebDir, mountWeb } from "./routes/static";
import type { RunnerClient } from "./runner/client";
import { RunnerHub } from "./runner/hub";
import { RunnerIdleRestart } from "./runner/idle-restart";
import {
  defaultRunnerLaunch,
  type RunnerLaunchConfig,
  type RunnerStartTimeouts,
} from "./runner/launcher";
import { loopbackOrigins, securityMiddleware } from "./security";
import { type AppServices, createServices, type ServicesOptions } from "./services/container";
import { ServiceError } from "./services/errors";
import { type Exec, runTool } from "./services/exec";
import { FILE_RESET_NOTICES, reportFileReset } from "./services/file-reset-notice";
import { startMemoryLog } from "./services/memory-log";
import { SearchBackfill } from "./services/search/backfill";
import { createSecretStore, MemorySecretStore, type SecretStore } from "./services/secrets";
import { sessionWorkdir } from "./services/sessions/workdir";
import type { Locate } from "./services/setup/tool-lookup";
import { oneShotsInFlight, type UtilityService } from "./services/utility";
import { SettingsStore } from "./settings-store";

export interface StartServerOptions {
  /**
   * Port to listen on, on 127.0.0.1 only (§3, §15). 0 picks a free port.
   */
  port: number;
  /** Data directory (`~/.codefactory` by default; resolve it with `resolveHome`). */
  dataDir: string;
  /** Per-install token required on every request (§15). */
  token: string;
  /**
   * How to start the runner. `undefined` = auto-detect (bundle or monorepo source),
   * `false` = don't use a runner (tests, UI-only work).
   */
  runner?: RunnerLaunchConfig | false;
  /** How long to wait for a runner this server spawns (tests shorten the slow-start note). */
  runnerStartTimeouts?: RunnerStartTimeouts;
  /**
   * No command to the runner gives up sooner than this (tests on a busy machine raise it above
   * the product's 5-30 s deadlines). Default: each command's own deadline.
   */
  runnerRequestTimeoutFloorMs?: number;
  /** Load the scripted Fake provider in the runner (development and tests). */
  enableFakeProvider?: boolean;
  /**
   * Delay between the Fake provider's streamed events in a runner this server starts, in ms.
   * Default: `CODEFACTORY_FAKE_DELAY_MS` (the server test suite sets 0), else the runner's 15.
   */
  fakeDelayMs?: number;
  /**
   * Load the real Claude Code, Codex and OpenCode adapters in a runner this server starts.
   * Default true, unless `CODEFACTORY_BUILTIN_PROVIDERS=0` (the server test suite sets it).
   */
  builtinProviders?: boolean;
  /**
   * Run OpenCode from this executable in a runner this server starts (`--opencode`): an
   * install outside PATH, or the fake OpenCode in tests.
   */
  openCodeExecutable?: string;
  /** Built web assets to serve; auto-detected when omitted. */
  webDir?: string;
  /** Extra allowed origins, e.g. the Vite dev server. */
  allowedOrigins?: string[];
  /** Drizzle migrations folder; auto-detected when omitted. */
  migrationsDir?: string;
  /** Wait for the runner handshake before resolving. Default false. */
  waitForRunner?: boolean;
  /** Called before scheduling shutdown requested through the API. */
  onShutdownStart?: () => void;
  /** Called after an API-requested shutdown finishes (the host exits the process). */
  onShutdownRequest?: (exitCode: number) => void;
  /** Secret storage: the OS keychain by default; `"memory"` for tests. */
  secrets?: SecretStore | "memory";
  /** Utility-model jobs (§7.4); one-shots through the runner's providers by default. */
  utility?: UtilityService;
  /** Runs CLI tools (detection, git); injectable for tests. */
  exec?: Exec;
  /** Finds claude, codex and gh for the setup checks; injectable for tests. */
  locate?: Locate;
  /**
   * Picks up PATH changes before a setup re-check (default: the Windows registry's `Path`).
   * Tests that pin PATH pass a no-op.
   */
  refreshPath?: () => Promise<unknown>;
  /** User home for provider config files and the default clone folder. */
  userHome?: string;
  /** Where clones go by default (`~/codefactory-projects`). */
  projectsDir?: string;
  /** How long `ask_user` waits for an answer before returning "pending" (default 4 min). */
  askUserWaitMs?: number;
  /** Batching window for live UI updates (default 40ms). */
  realtimeFlushMs?: number;
  /**
   * Image engines for `generate_image` (§12.5). Default: Codex, Gemini and OpenAI, or none
   * when built-in providers are off (`CODEFACTORY_BUILTIN_PROVIDERS=0`, the server test suite).
   */
  imageEngines?: ImageEngineRegistry;
  /** Cloud voice API base URLs (tests). */
  voice?: { elevenLabsBaseUrl?: string; openAiBaseUrl?: string };
  /** Selfvoice files and runtime (tests). */
  selfvoice?: ServicesOptions["selfvoice"];
  /** Orchestration seams and timings (§8): GitHub/automation ports, wake debounce, ask_pm wait. */
  orchestration?: ServicesOptions["orchestration"];
  /**
   * GitHub (§9): API transport and poll intervals for tests, and `sync: false` to skip
   * background polling (default on unless `CODEFACTORY_GITHUB_SYNC=0`).
   */
  github?: ServicesOptions["github"] & { sync?: boolean };
  /** Jira's connection, sign-in and timing seams (tests). */
  jira?: Omit<NonNullable<ServicesOptions["jira"]>, "serverUrl">;
  /** Teams' transport (tests). */
  teams?: Omit<NonNullable<ServicesOptions["teams"]>, "serverUrl">;
  /** Automations (§10): clock, scheduler timings and file rescans for tests. */
  automations?: ServicesOptions["automations"];
  /** Factory loop (§10.1): tick interval, background ticking, a scripted GitHub for tests. */
  factory?: ServicesOptions["factory"];
  /** Run first-run detection in the background on launch (default true). */
  checkSetupOnStart?: boolean;
  /**
   * How the hosting process was started and how it restarts into another CodeFactory version
   * (§16). The `codefactory` CLI passes it; without it the server counts as running from source.
   */
  selfUpdate?: ServicesOptions["selfUpdate"];
  /** Update check transport and interval (tests). */
  updates?: ServicesOptions["updates"];
  /** Worktree cleanup clock and sweep timings (tests). */
  worktreeCleanup?: ServicesOptions["worktreeCleanup"];
  /** Automatic retry waits (tests). */
  autoRetry?: ServicesOptions["autoRetry"];
  /** Clone URLs and brokered git credentials for sandbox runners (tests inject one). */
  gitBroker?: ServicesOptions["gitBroker"];
  /**
   * Execution backends for projects whose sessions run in sandboxes (`docs/remote-runners.md`
   * §5): Docker through the `docker` CLI by default; tests script one.
   */
  executionBackends?: { docker?: ExecutionBackend };
  /** How long a new sandbox's runner may take to answer (default 2 minutes). */
  sandboxConnectTimeoutMs?: number;
  /** The environment a restricted sandbox's upstream proxy is read from (tests; default: this process's). */
  sandboxEnv?: NodeJS.ProcessEnv;
  log?: (message: string) => void;
}

export interface RunningServer {
  port: number;
  /** Base URL, e.g. `http://127.0.0.1:4317`. */
  url: string;
  /** URL that authenticates the browser on first load. */
  launchUrl: string;
  paths: HomePaths;
  store: EventStore;
  database: Database;
  services: AppServices;
  /** The home runner's client (none when the runner is off). */
  runner: RunnerClient | undefined;
  /** Every runner the server drives, and which one serves each session. */
  runners: RunnerHub;
  /** Stop listening and disconnect from the runner (which keeps running). */
  close(opts?: { stopRunner?: boolean }): Promise<void>;
}

/**
 * Start the CodeFactory server (§4.1). This is the only entry point.
 */
export async function startServer(opts: StartServerOptions): Promise<RunningServer> {
  const log = opts.log ?? (() => {});
  const paths = ensureHome(opts.dataDir);
  const database = openDatabase(paths.db, opts.migrationsDir);
  const store = new EventStore(database.db);
  const settings = new SettingsStore(paths.settings);
  if (settings.reset) reportFileReset(settings.reset, FILE_RESET_NOTICES.settings, { store, log });
  const startedAt = Date.now();
  let port = opts.port;
  let runner: RunnerClient | undefined;
  let idleRestart: RunnerIdleRestart | undefined;
  let closing: Promise<void> | undefined;

  // Runners call back into the terminal and browser bridges and session recovery, which exist
  // once the services and routes below are made; nothing connects before `add` at the end.
  const runners = new RunnerHub({
    db: database.db,
    store,
    mcpUpstreamUrl: () => `http://127.0.0.1:${port}/mcp`,
    // Sandboxed runners reach the same MCP handler over their link (`/mcp` stays loopback).
    mcpLink: (request, mcpOpts) => mcp(request, mcpOpts),
    providerProcesses: () => settings.get().providerProcesses,
    onStatus: () => hub.broadcastRunner(runners.status()),
    onStream: (stream) => {
      if (stream.kind === "pty.output") terminals.onStream(stream);
      else browserBridge.onStream(stream);
    },
    onReady: (runnerId) => {
      services.checksLoop.onRunnerReady();
      void services.recovery.onRunnerReady(runnerId);
    },
    requestTimeoutFloorMs: opts.runnerRequestTimeoutFloorMs,
    log,
  });
  const runnerStatus = () => runners.status();
  const hub = new WsHub(store, database.db, runnerStatus, {
    flushMs: opts.realtimeFlushMs,
    updateStatus: () => services.updates.snapshot(),
    artifacts: { artifactForPath: (path) => services.artifacts.artifactForPath(path) },
  });
  const secrets =
    opts.secrets === "memory"
      ? new MemorySecretStore()
      : (opts.secrets ?? (await createSecretStore(log)));
  const builtin = opts.builtinProviders ?? process.env.CODEFACTORY_BUILTIN_PROVIDERS !== "0";
  const exec = opts.exec ?? runTool;
  const docker =
    opts.executionBackends?.docker ??
    new DockerBackend({ home: paths.home, exec, gitIdentity: () => gitIdentity(exec), log });
  const sandboxTrust = new SandboxTrustService({
    home: paths.home,
    settings: () => settings.get().sandboxes,
    ...(opts.sandboxEnv ? { env: opts.sandboxEnv } : {}),
    ...(docker instanceof DockerBackend ? { checkHttps: (o) => docker.checkHttps(o) } : {}),
  });
  const sandboxAgents = new SandboxAgentsService({
    settings: () => settings.get(),
    gatewayKey: () => secrets.get("gateway.apiKey"),
    claudeSettings: () => readClaudeSettings(opts.userHome ?? homedir()),
    ...(docker instanceof DockerBackend ? { docker } : {}),
    trust: sandboxTrust,
  });
  // "Keep sandboxes ready": idle sandboxes for the next sessions; does nothing while it is off.
  const sandboxPool = new SandboxPool({
    docker,
    settings: () => settings.get().sandboxes,
    shapeFile: join(paths.home, "sandbox-pool.json"),
    taken: (recordId) => {
      const record = findRunnerRecord(database.db, recordId);
      return record !== undefined && record.state !== "deleted";
    },
    log,
  });
  settings.onChange(() => sandboxPool.fill());
  const sandboxes = new SandboxService({
    db: database.db,
    hub: runners,
    docker,
    trust: sandboxTrust,
    agents: sandboxAgents,
    pool: sandboxPool,
    // Sandboxes run only providers that need no credentials yet: Fake, when the server has it.
    fake: opts.enableFakeProvider === true,
    connectTimeoutMs: opts.sandboxConnectTimeoutMs,
    // The kill switch: off, every new session runs on this machine.
    enabled: () => settings.get().sandboxes.enabled,
    env: opts.sandboxEnv,
    log,
  });
  const services = createServices({
    db: database.db,
    store,
    settings,
    paths,
    runner: runners.home(),
    runners,
    sandboxes,
    secrets,
    exec: opts.exec,
    locate: opts.locate,
    refreshPath: opts.refreshPath,
    utility: opts.utility,
    userHome: opts.userHome,
    projectsDir: opts.projectsDir,
    askUserWaitMs: opts.askUserWaitMs,
    imageEngines: opts.imageEngines ?? (builtin ? undefined : new ImageEngineRegistry([])),
    voice: opts.voice,
    selfvoice: opts.selfvoice,
    orchestration: opts.orchestration,
    github: opts.github,
    jira: { ...opts.jira, serverUrl: () => `http://127.0.0.1:${port}` },
    // Microsoft matches a loopback address by its path and ignores the port, but its portal
    // takes `localhost` more readily than `127.0.0.1`.
    teams: { ...opts.teams, serverUrl: () => `http://localhost:${port}` },
    automations: opts.automations,
    factory: opts.factory,
    selfUpdate: opts.selfUpdate,
    updates: opts.updates,
    worktreeCleanup: opts.worktreeCleanup,
    autoRetry: opts.autoRetry,
    gitBroker: opts.gitBroker,
    log,
  });
  // Find out early whether `generate_image` can be offered to agents.
  void services.images.refresh();
  services.lifecycle.start();
  services.orchestration.start();
  services.github.start({ sync: opts.github?.sync ?? process.env.CODEFACTORY_GITHUB_SYNC !== "0" });
  // A folder may have gained a git checkout or a GitHub remote while CodeFactory was away.
  services.redetector.start();
  services.usage.start();
  services.automations.start();
  services.jira.start();
  services.factory.start();
  // Carries on the site imports that were under way before a restart (§12.7).
  services.contextImports.start();
  // Checks projects with ground truth for a moved default branch (§12.8).
  services.groundTruth.start();
  services.groundTruthSurveys.start();
  services.worktreeCleanup.start();
  services.storage.start();
  services.unwatchedApprovals.start();
  // Also shows the images of tool calls stored while the server stopped mid-copy.
  void services.generatedImages.start();
  services.prFeedback.start();
  services.triageOnClose.start();
  services.archiveOnMerge.start();
  services.mergeOverlap.start();
  services.prGates.start();
  services.agentFailover.start();
  services.autoRetry.start();
  settings.onChange(() => services.providerHealth.settingsChanged());
  services.checksLoop.start();
  // Settles failed runs whose work moved on, including those left from before a restart.
  services.inboxSettler.start();
  const stopUpdateEvents = services.updates.onChange((status) => hub.broadcastUpdate(status));
  services.updates.start();

  let baseOrigins = new Set<string>();
  const app = new Hono();
  const wss = new WebSocketServer({ noServer: true });
  const httpServer = createAdaptorServer({ fetch: app.fetch, websocket: { server: wss } });
  const tokenCookie = () => `codefactory_token_${port}`;
  const allowedOrigins = () => baseOrigins;
  // First, so the "locked" and "forbidden" answers carry the policy too.
  app.use("*", contentSecurityPolicy());
  app.use(
    "*",
    securityMiddleware({
      token: opts.token,
      cookieName: tokenCookie,
      allowedOrigins,
      // `/mcp` authenticates agents with per-session tokens instead of the install token.
      // Atlassian sends the browser back here after the Jira sign-in: the cookie is SameSite=Strict, so
      // that cross-site return carries none; the sign-in's own one-time `state` guards it instead.
      publicPaths: new Set(["/api/health", "/mcp", "/api/jira/callback", "/api/teams/callback"]),
    }),
  );
  const api = createApi({
    services,
    runnerStatus,
    startedAt,
    token: opts.token,
    log,
    restartRunner: async () => {
      if (!runner) throw new ServiceError(503, "runner_unavailable", "The runner is not available");
      try {
        await runner.restartRunner();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new ServiceError(503, "runner_restart_failed", message);
      }
    },
    shutdown: ({ stopRunner }) => {
      opts.onShutdownStart?.();
      setTimeout(() => {
        void close({ stopRunner })
          .catch((error: unknown) => {
            log(`server shutdown failed: ${String(error)}`);
            return 1;
          })
          .then((exitCode) => opts.onShutdownRequest?.(exitCode ?? 0));
      }, 50);
    },
  });
  app.route("/api", api);
  const mcp = createMcpHandler({ tokens: services.mcpTokens, registry: services.tools, log });
  app.all("/mcp", (c) => mcp(c.req.raw));
  app.get(
    "/ws",
    upgradeWebSocket(() => hub.handlers()),
  );
  const terminals = new TerminalBridge({
    runner: services.runner,
    runners,
    cwdFor: (sessionId) => {
      const session = sessionId ? services.sessionRepo.find(sessionId)?.session : undefined;
      return session ? sessionWorkdir(session) : paths.home;
    },
    log,
  });
  const stopTerminalEvents = store.subscribe((events) => terminals.onEvents(events));
  app.get("/ws/pty", async (c, next) => {
    const query = TerminalQuery.safeParse(c.req.query());
    if (!query.success)
      return c.json({ error: { code: "bad_request", message: "Invalid terminal query" } }, 400);
    return upgradeWebSocket(() => terminals.handlers(query.data))(c, next);
  });
  const browserBridge = mountBrowserSockets(app, services, log);
  mountWeb(app, findWebDir(opts.webDir));

  port = await listenOnLoopback(httpServer as import("node:http").Server, opts.port);
  baseOrigins = new Set([...loopbackOrigins(port), ...(opts.allowedOrigins ?? [])]);
  const url = `http://127.0.0.1:${port}`;
  const lock: ServerLock = {
    pid: process.pid,
    port,
    version: CODEFACTORY_VERSION,
    startedAt: new Date(startedAt).toISOString(),
  };
  writeJsonFile(paths.serverLock, lock);
  log(`server listening on ${url}`);
  // Index transcript items the search index hasn't seen yet, a batch at a time (§6).
  const searchBackfill = new SearchBackfill(database.db, { log });
  searchBackfill.start();
  if (opts.checkSetupOnStart !== false) {
    // Re-check tools silently on every launch (§14 step 6); results are cached.
    services.setup
      .status({ refresh: true })
      .catch((error: unknown) => log(`setup: ${String(error)}`));
  }

  if (opts.runner !== false) {
    const envDelay = process.env.CODEFACTORY_FAKE_DELAY_MS;
    const fakeDelayMs = opts.fakeDelayMs ?? (envDelay ? Number(envDelay) : undefined);
    const args = [
      ...(opts.enableFakeProvider ? ["--fake"] : []),
      ...(opts.enableFakeProvider && fakeDelayMs !== undefined
        ? ["--fake-delay-ms", String(fakeDelayMs)]
        : []),
      ...(builtin ? [] : ["--no-builtin"]),
      ...(opts.openCodeExecutable ? ["--opencode", opts.openCodeExecutable] : []),
    ];
    const launch = opts.runner ?? defaultRunnerLaunch(args) ?? null;
    runner = runners.add({
      id: HOME_RUNNER_ID,
      backend: "local",
      home: true,
      dir: paths.home,
      lockFile: paths.runnerLock,
      launch,
      startTimeouts: opts.runnerStartTimeouts,
    });
    const started = runner.start();
    if (opts.waitForRunner) await started;
    else started.catch((error: unknown) => log(`runner: ${String(error)}`));
    idleRestart = new RunnerIdleRestart({
      enabled: () => settings.get().providerProcesses.restartWhenIdle,
      runner,
      // Studio's agents (one-shot calls) count too: an idle restart would cut a compare off.
      busy: () =>
        services.sessionRepo.list({ status: [...ACTIVE_SESSION_STATUSES] }).length > 0 ||
        oneShotsInFlight() > 0 ||
        services.studio.busy(),
      log,
    });
    idleRestart.start();
  }

  // Sessions in containers from before this start continue there, through new links.
  void sandboxes.reattach();
  // Selfvoice loads its model ahead of the first clip when it is the dictation engine, or becomes it,
  // and frees it when another engine is chosen.
  let dictationEngine = settings.get().voice.dictation.engine;
  if (dictationEngine === "local") void services.selfvoice.warmUp();
  settings.onChange((next) => {
    const engine = next.voice.dictation.engine;
    if (engine === "local" && dictationEngine !== "local") void services.selfvoice.warmUp();
    if (engine !== "local" && dictationEngine === "local") void services.selfvoice.unload();
    dictationEngine = engine;
  });
  // Idle sandboxes left from before go; with "Keep sandboxes ready" on, the pool fills again.
  void sandboxPool.start(async () => (await docker.prepare()).image);

  // Every few minutes, a line on memory and what holds it, so a long compare's trend shows.
  const stopMemoryLog = startMemoryLog(log, () => ({
    ...hub.socketStats(),
    comparing: services.studio.parity.comparing,
  }));

  async function close(closeOpts: { stopRunner?: boolean } = {}): Promise<void> {
    closing ??= (async () => {
      stopMemoryLog();
      idleRestart?.stop();
      services.lifecycle.stop();
      services.orchestration.stop();
      services.github.stop();
      services.jira.stop();
      // Its git checks run in project folders: waited for below, before the database closes.
      const redetectorStopped = services.redetector.stop();
      services.usage.stop();
      services.automations.stop();
      services.factory.stop();
      services.contextImports.stop();
      services.groundTruth.stop();
      services.groundTruthSurveys.stop();
      services.worktreeCleanup.stop();
      services.storage.stop();
      services.unwatchedApprovals.stop();
      services.generatedImages.stop();
      services.prFeedback.stop();
      services.triageOnClose.stop();
      services.archiveOnMerge.stop();
      services.mergeOverlap.stop();
      services.prGates.stop();
      services.autoRetry.stop();
      services.agentFailover.stop();
      services.providerHealth.stop();
      services.checksLoop.stop();
      services.inboxSettler.stop();
      services.updates.stop();
      await searchBackfill.stop();
      await services.selfvoice.unload();
      await redetectorStopped;
      stopUpdateEvents();
      stopTerminalEvents();
      // Idle sandboxes go with the server; a slow Docker never holds up the stop for long.
      await Promise.race([sandboxPool.stop(), new Promise((r) => setTimeout(r, 15_000).unref())]);
      await runners.close({ stopHome: closeOpts.stopRunner });
      hub.close();
      wss.close();
      // Close open connections (a browser tab, a proxy's keep-alive) too, or close() waits on them.
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
        if ("closeAllConnections" in httpServer) httpServer.closeAllConnections();
      });
      database.close();
      rmSync(paths.serverLock, { force: true });
    })();
    return closing;
  }

  return {
    port,
    url,
    launchUrl: `${url}/?token=${opts.token}`,
    paths,
    store,
    database,
    services,
    runner,
    runners,
    close,
  };
}

/** Type of the HTTP API for the Hono RPC client (`hc<AppType>(baseUrl + "/api")`). */
export type AppType = ReturnType<typeof createApi>;

/** The user's git name and email on this machine, for commits made in sandboxes. */
async function gitIdentity(exec: Exec): Promise<{ name: string | null; email: string | null }> {
  const read = async (key: string) => {
    const result = await exec("git", ["config", "--get", key], { timeoutMs: 5_000 });
    return result.code === 0 ? result.stdout.trim() || null : null;
  };
  return { name: await read("user.name"), email: await read("user.email") };
}

/** Listen on 127.0.0.1 only, exclusively; resolves with the port (`0` picks a free one). */
function listenOnLoopback(server: import("node:http").Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port, host: "127.0.0.1", exclusive: true }, () => {
      server.off("error", reject);
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : port);
    });
  });
}
