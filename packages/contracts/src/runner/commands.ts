import { z } from "zod";
import { McpServerSpec } from "../agent-config";
import {
  MCP_TEST_MAX_TIMEOUT_MS,
  McpServerTestResult,
  McpStdioEnv,
} from "../agent-config-mcp-test";
import { CHECK_OUTPUT_LIMIT } from "../checks";
import { AutonomyLevel, Id, ProviderId, ReasoningEffort } from "../common";
import { UnpushedWork } from "../execution";
import { GatewayConfig } from "../gateway";
import { UserInput } from "../input";
import { CHECK_MAX_TIMEOUT_SEC, ProjectConfigFile } from "../project-config";
import {
  ProjectModels,
  ProviderInfo,
  ProviderStatus,
  RuntimeResponse,
  SessionOptions,
} from "../provider";
import { ProviderHistoryCommandResults, ProviderHistoryCommands } from "../provider-history";
import { ProviderProcessSettings } from "../settings";
import { WorktreeFilePatterns } from "../worktree-files";
import { BrowserCommandResults, BrowserCommands } from "./browser";
import { BrowserFormCommandResults, BrowserFormCommands } from "./browser-forms";
import { GitCredential, WorkspaceFsCommandResults, WorkspaceFsCommands } from "./workspace-fs";

/** Terminal (node-pty) id, unique per runner. */
export const PtyId = z.string().min(1).max(100);

/** Most characters of a failed setup command's output kept in `workspace.prepare` results. */
export const SETUP_TAIL_LIMIT = 2000;

/** Index of a turn checkpoint: 0 is the baseline at session start, n the end of turn n. */
export const CheckpointIndex = z.int().nonnegative();

/**
 * How a worktree's commit stood to the commit a reset was asked for (`workspace.reset` with
 * `keepCommitsAs`): `same`, `behind` it (the reset is a fast-forward), `ahead` of it (it has
 * commits that were never pushed, so nothing was reset) or `diverged` (each has commits the
 * other lacks; the worktree's commit was kept under a ref before the reset).
 */
export const WorkspaceResetRelation = z.enum(["same", "behind", "ahead", "diverged"]);
export type WorkspaceResetRelation = z.infer<typeof WorkspaceResetRelation>;

/** Per-file change summary of a diff. */
export const DiffFileStat = z.object({
  path: z.string(),
  /** Previous path for renames and copies. */
  oldPath: z.string().optional(),
  status: z.enum(["added", "modified", "deleted", "renamed", "copied", "type_changed"]),
  additions: z.int().nonnegative(),
  deletions: z.int().nonnegative(),
  binary: z.boolean(),
});
export type DiffFileStat = z.infer<typeof DiffFileStat>;

/**
 * Commands the server sends to a runner (§4.3), discriminated on `name`.
 * Each has a matching result schema in `RunnerCommandResults`.
 */
export const RunnerCommand = z.discriminatedUnion("name", [
  /** Report sessions, terminals and journal state. */
  z.object({ name: z.literal("runner.status") }),
  /** Finish or pause running turns, then stop accepting work (before an upgrade). */
  z.object({
    name: z.literal("runner.drain"),
    reason: z.string(),
    /** Max time to wait for running turns before interrupting them. Default 5 minutes. */
    timeoutMs: z.int().positive().optional(),
    /** Exit the process once drained, so the server starts a fresh runner (upgrades). */
    exitWhenDrained: z.boolean().optional(),
  }),
  /** Runtime configuration pushed by the server after each handshake. */
  z.object({
    name: z.literal("runner.configure"),
    /** Where the local MCP proxy forwards to (the server's `/mcp`); `null` disables it. */
    mcpUpstreamUrl: z.url().nullable(),
    /**
     * Forward the proxy's requests over this connection instead (`mcp.request` frames, for a
     * runner that can't reach the server's loopback); `mcpUpstreamUrl` is then `null`.
     */
    mcpLink: z.boolean().optional(),
    /** How long the runner keeps idle or stuck agent processes (`Settings.providerProcesses`). */
    providerProcesses: ProviderProcessSettings.optional(),
  }),
  /** Exit the runner process after closing sessions and terminals. */
  z.object({ name: z.literal("runner.shutdown") }),
  /**
   * Detect installed providers (all when `providerId` is omitted). Also refreshes their model
   * lists: in the background, or before answering when `waitForModels` is set.
   */
  z.object({
    name: z.literal("provider.detect"),
    providerId: ProviderId.optional(),
    /** Answer only once the model lists are refreshed, and include them as `providers`. */
    waitForModels: z.boolean().optional(),
    /**
     * `false`: only detect (installed, signed in), leaving the model lists alone; for periodic
     * availability checks, which must not start provider CLIs to list models. Default true.
     */
    refreshModels: z.boolean().optional(),
  }),
  /**
   * A provider's models for one project (`capabilities.projectModels`), with the project's own
   * config included; the provider's usual list for any other provider. Kept per project, so
   * only `refresh` (or a change to the project's config) asks the provider again.
   */
  z.object({
    name: z.literal("provider.models"),
    providerId: ProviderId,
    /** The project's folder on the runner's machine (its main checkout). */
    projectDir: z.string().min(1),
    refresh: z.boolean().optional(),
  }),
  /** One tool-less utility-model call (§7.4) through a provider's `utilityModel()`. */
  z.object({
    name: z.literal("provider.oneShot"),
    providerId: ProviderId,
    prompt: z.string().min(1),
    system: z.string().optional(),
    /** Provider model id; the provider's small default when omitted. */
    model: z.string().optional(),
    timeoutMs: z.int().positive().max(300_000).optional(),
    /**
     * The company model gateway for this call (§7.6), when one is on. Holds the API key: it is
     * never stored or logged, and a provider without `capabilities.gateway` ignores it.
     */
    gateway: GatewayConfig.optional(),
  }),
  /**
   * Copy a conversation into a new one (`capabilities.fork`): the result is the copy's resume
   * token; the original is untouched. Fails with `unsupported` for a provider that can't fork.
   */
  z.object({
    name: z.literal("provider.fork"),
    providerId: ProviderId,
    /** The resume token of the conversation to copy. */
    resumeToken: z.string().min(1),
    /** An existing folder of the project, for providers that run a process to fork. */
    cwd: z.string().min(1),
    /**
     * Copy only through the turn that reported this fork point (`forkPoint` on a turn's end
     * event); later turns are left out. Omitted: the whole conversation.
     */
    upTo: z.string().min(1).optional(),
  }),
  /** `provider.history.*` (`capabilities.vendorHistory`), defined in `../provider-history`. */
  ...ProviderHistoryCommands,
  /**
   * Create or reuse the working directory for a session (worktree or clone, then setup
   * commands). `clone` is for a runner that doesn't share the server's disk (a sandbox,
   * `docs/remote-runners.md` §9.1): the runner clones `remoteUrl` into a folder it chooses,
   * `<runnerHome>/ws/<sessionShort>`, and returns it as `cwd`; no `repoPath` or `path` is sent.
   */
  z
    .object({
      name: z.literal("workspace.prepare"),
      sessionId: Id,
      /** The project's folder on the runner's machine; required except for `clone`. */
      repoPath: z.string().min(1).optional(),
      strategy: z.enum(["worktree", "repo_root", "existing", "clone"]),
      /** Target directory for `worktree` / `existing`. */
      path: z.string().optional(),
      branch: z.string().optional(),
      baseRef: z.string().optional(),
      setupCommands: z.array(z.string()).default([]),
      /** Used for the default worktree path `<home>/wt/<projectSlug>/<sessionShort>`. */
      projectSlug: z
        .string()
        .regex(/^[a-z0-9][a-z0-9-]{0,39}$/)
        .optional(),
      /** `git fetch origin` before branching (when an `origin` remote exists). */
      fetch: z.boolean().optional(),
      /** Run `.codefactory/project.json` `setup` commands before `setupCommands`. Default true. */
      runProjectSetup: z.boolean().optional(),
      /**
       * The `.codefactory/project.json` setup command lists a person has seen (§9 setup scripts):
       * the project folder's own, and the ones the user allowed. When given, a new workspace's
       * project setup runs only when it equals one of them, command for command; otherwise it
       * is held (not run) and returned as `heldSetup`. Omitted: project setup runs as it is.
       */
      seenSetups: z.array(z.array(z.string())).optional(),
      /**
       * A forked session's starting point: once a new worktree is created, its files are made to
       * match this checkpoint of another session (as uncommitted changes on top of the branch)
       * before setup commands run. Ignored when the worktree already existed. Not supported
       * with `clone` (`unsupported`).
       */
      restoreCheckpoint: z.object({ sessionId: Id, index: CheckpointIndex }).optional(),
      /**
       * `worktree`: patterns of git-ignored files to copy from `repoPath` into a worktree this
       * command creates, before setup (`Project.worktreeFiles`, §9). A file the worktree already
       * has is never overwritten. Ignored when the worktree already existed.
       */
      copyFiles: WorktreeFilePatterns.optional(),
      /** `clone`: the repository to clone (the project's `origin`). */
      remoteUrl: z.string().min(1).max(2048).optional(),
      /** `clone`: a shallow clone of this many commits. */
      depth: z.int().positive().optional(),
      /** `clone` and `fetch`: the credential for that git operation only (§9.2). */
      credential: GitCredential.optional(),
    })
    .superRefine((cmd, ctx) => {
      if (cmd.strategy === "clone" ? !cmd.remoteUrl : !cmd.repoPath) {
        ctx.addIssue({
          code: "custom",
          path: [cmd.strategy === "clone" ? "remoteUrl" : "repoPath"],
          message: cmd.strategy === "clone" ? "clone needs remoteUrl" : "repoPath is required",
        });
      }
    }),
  /**
   * Remove a session worktree (and optionally its branch). Idempotent: a missing path, or a
   * half-deleted folder under `<home>/wt/<project>/<session>` that is no longer a git worktree,
   * ends `removed`. A folder under `<home>/wt` is moved to `<home>/wt/.trash` (all or nothing)
   * and deleted in the background; nothing is ever deleted through a symlink or junction.
   * Fails with `worktree_dirty` (uncommitted changes, not forced), `worktree_locked`,
   * `worktree_in_use` (a file is held open; the worktree is untouched, retry later) or
   * `not_a_worktree` (left alone: not this repository's worktree, or outside `<home>/wt`).
   */
  z.object({
    name: z.literal("workspace.remove"),
    repoPath: z.string().min(1),
    path: z.string().min(1),
    deleteBranch: z.string().optional(),
    /** Remove even with uncommitted changes. */
    force: z.boolean().optional(),
  }),
  /** Open a provider session; optionally start the first turn. */
  z.object({
    name: z.literal("session.start"),
    sessionId: Id,
    providerId: ProviderId,
    options: SessionOptions,
    input: UserInput.optional(),
    /** Snapshot the cwd at session start and every turn end (§9). Default true in git repos. */
    checkpoints: z.boolean().optional(),
  }),
  /** Start a new turn. */
  z.object({ name: z.literal("session.send"), sessionId: Id, input: UserInput }),
  /** Inject input into the running turn (requires `capabilities.steer`). */
  z.object({ name: z.literal("session.steer"), sessionId: Id, input: UserInput }),
  z.object({ name: z.literal("session.interrupt"), sessionId: Id }),
  /**
   * Compact the conversation now, as a turn of its own (`capabilities.compact`): the provider
   * summarizes its history to free up context. `turn_running` while a turn runs, `unsupported`
   * when the provider can't compact on demand.
   */
  z.object({ name: z.literal("session.compact"), sessionId: Id }),
  /** Answer an approval request or user question. */
  z.object({
    name: z.literal("session.respond"),
    sessionId: Id,
    requestId: Id,
    response: RuntimeResponse,
  }),
  /** Close the provider session (resumable later via its resume token). */
  z.object({ name: z.literal("session.stop"), sessionId: Id }),
  /**
   * Change model/effort for the next turn, and/or the autonomy level (§11.2): from the next
   * tool call when the provider reports `liveAutonomy`, otherwise from the next turn. `planMode`
   * turns plan mode on or off (`capabilities.planMode`). `unsupported` when the provider
   * cannot change a requested setting live.
   */
  z.object({
    name: z.literal("session.configure"),
    sessionId: Id,
    model: z.string().nullable().optional(),
    effort: ReasoningEffort.nullable().optional(),
    autonomy: AutonomyLevel.optional(),
    planMode: z.boolean().optional(),
  }),
  z.object({
    name: z.literal("pty.open"),
    ptyId: PtyId,
    cwd: z.string().min(1),
    shell: z.string().optional(),
    args: z.array(z.string()).optional(),
    cols: z.int().positive(),
    rows: z.int().positive(),
    env: z.record(z.string(), z.string()).optional(),
    sessionId: Id.optional(),
  }),
  z.object({ name: z.literal("pty.input"), ptyId: PtyId, data: z.string() }),
  z.object({
    name: z.literal("pty.resize"),
    ptyId: PtyId,
    cols: z.int().positive(),
    rows: z.int().positive(),
  }),
  z.object({ name: z.literal("pty.close"), ptyId: PtyId }),
  /** Scrollback and state of a terminal, for (re)attaching a view. */
  z.object({ name: z.literal("pty.attach"), ptyId: PtyId }),
  /** `browser.*` (§12.2), defined in `./browser`; `<select>` menus and file inputs in `./browser-forms`. */
  ...BrowserCommands,
  ...BrowserFormCommands,
  /**
   * Run one of a session's project checks (§9 Project checks) in its working directory and
   * report how it ended, with the end of its combined output. One check runs per session at a
   * time; `check.cancel` and `session.stop` kill it. Fails with `cwd_missing` when the folder is
   * gone and `check_running` when the session already runs one.
   */
  z.object({
    name: z.literal("check.run"),
    sessionId: Id,
    cwd: z.string().min(1),
    command: z.string().min(1),
    /** Kill the command's process tree after this long. */
    timeoutMs: z
      .int()
      .positive()
      .max(CHECK_MAX_TIMEOUT_SEC * 1000),
    /**
     * Add `CI=true` to its environment as agent sessions get it (§4.2): a `CI` the runner's own
     * environment sets is kept. Default true; false (`Project.agentCiEnv` off) adds nothing.
     */
    ciEnv: z.boolean().optional(),
    /**
     * More variables for its environment (`CODEFACTORY_BASE`, §9 Gates). A runner from before
     * this field drops it and runs the check without them.
     */
    env: z.record(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/), z.string().max(2000)).optional(),
  }),
  /**
   * Create or move the default-branch guard's worktree (§10.1): one per project at
   * `<home>/wt/<projectSlug>/guard`, detached at the freshly fetched head of `branch`, never
   * the project's own checkout. It moves in place, so nothing is copied again; the project's
   * setup runs only when the worktree is new, or the setup commands or a lockfile changed since
   * setup last ran there. Setup that matches none of `seenSetups` is held, as for a session's
   * worktree. Fails with `check_running` while a check runs in it. A runner from before this
   * command refuses it (`bad_request`).
   */
  z.object({
    name: z.literal("workspace.guard"),
    repoPath: z.string().min(1),
    projectSlug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    /** The default branch. */
    branch: z.string().min(1).max(250),
    seenSetups: z.array(z.array(z.string())).optional(),
    /**
     * Fetch `origin` before reading the default branch's head (default: yes). A read that
     * prepares the worktree once per gate asks for the fetch on the first and says `false` on
     * the others, so a large repository is fetched once per read: the later ones read the head
     * the first fetch left. A runner from before this field fetches every time, as it did.
     */
    fetch: z.boolean().optional(),
  }),
  /**
   * Reset a work's worktree to a commit, in place (§10.1, One worktree per piece of work): a
   * checkpoint of what is there first (under `sessionId`, so nothing is lost), then its branch
   * and tracked files to `ref`, then untracked files removed. Ignored files (dependencies, build
   * caches) are kept. Only a CodeFactory worktree (`<home>/wt/<project>/<session>`) is reset,
   * never the project's own checkout (`not_a_worktree`). Refused, with nothing touched, while a
   * session hosted in the folder has a turn running (`turn_running`) or a check runs in it
   * (`check_running`). A runner from before this command refuses it (`bad_request`).
   */
  z.object({
    name: z.literal("workspace.reset"),
    /** The worktree's folder. */
    cwd: z.string().min(1),
    /** The session whose checkpoints get the one taken before the reset. */
    sessionId: Id,
    /** The commit to reset to: a sha, or a ref such as `origin/<branch>`. */
    ref: z.string().min(1).max(250),
    /** `git fetch origin` first (when an `origin` remote exists), so `ref` is current. */
    fetch: z.boolean().optional(),
    /**
     * The branch the worktree must be on afterwards (a pull request's head branch, for an agent
     * that pushes from it). A worktree on another branch, or detached, is switched to it at
     * `ref`. Absent: the branch checked out stays, and moves to `ref`.
     */
    branch: z.string().min(1).max(250).optional(),
    /**
     * Do nothing, and take no checkpoint, when the worktree is already at `ref` (on `branch`,
     * when given) with no uncommitted changes. Absent: it is always checkpointed and reset.
     */
    whenNeeded: z.boolean().optional(),
    /**
     * Look at how the worktree's commit relates to `ref` first, so no commit is lost (the answer
     * says which in `relation`):
     * - behind `ref`, or at it: reset as usual (a fast-forward);
     * - ahead of it (commits that were never pushed): nothing is touched, and the answer says
     *   how many (`ahead`);
     * - diverged: the worktree's commit is kept as `refs/codefactory/set-aside/<this>/<n>`
     *   before the reset, and the answer names it (`setAside`).
     * Absent: the worktree goes to `ref` whatever it was at.
     */
    keepCommitsAs: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/)
      .optional(),
  }),
  /** Kill the session's running check, if any (`cancelled` says whether one ran). */
  z.object({ name: z.literal("check.cancel"), sessionId: Id }),
  /** Snapshot the worktree into `refs/codefactory/checkpoints/<session>/<n>` (§9). */
  z.object({
    name: z.literal("git.checkpoint"),
    sessionId: Id,
    cwd: z.string(),
    index: z.int().nonnegative(),
  }),
  z.object({ name: z.literal("git.status"), cwd: z.string() }),
  /**
   * What exists only in this clone (`UnpushedWork`): uncommitted changes, commits no remote has
   * and stashes. Asked before a container's clone is deleted (#337).
   */
  z.object({ name: z.literal("git.unpushed"), cwd: z.string() }),
  /** Unified diff `fromRef..toRef`; without `toRef`, against the working tree incl. untracked files. */
  z.object({
    name: z.literal("git.diff"),
    cwd: z.string(),
    fromRef: z.string(),
    toRef: z.string().optional(),
  }),
  z.object({
    name: z.literal("git.branches"),
    cwd: z.string(),
    includeRemote: z.boolean().optional(),
  }),
  /** Stage (all changes, or `paths`) and commit. */
  z.object({
    name: z.literal("git.commit"),
    cwd: z.string(),
    message: z.string().min(1),
    paths: z.array(z.string()).optional(),
  }),
  z.object({
    name: z.literal("git.push"),
    cwd: z.string(),
    /** Default `origin`. */
    remote: z.string().optional(),
    /** Default: the current branch. */
    branch: z.string().optional(),
    /** Set the upstream (`-u`). Default true. */
    setUpstream: z.boolean().optional(),
    forceWithLease: z.boolean().optional(),
    /** The credential for this push only (§9.2); a local runner uses the user's own git setup. */
    credential: GitCredential.optional(),
  }),
  z.object({
    name: z.literal("checkpoint.list"),
    cwd: z.string(),
    sessionId: Id,
    /**
     * First wait for checkpoints the runner is still writing for this session (the one for a
     * turn that just ended), so the list ends with the state the conversation has reached.
     */
    settled: z.boolean().optional(),
  }),
  /** Diff between two checkpoints; without `to`, against the current working tree. */
  z.object({
    name: z.literal("checkpoint.diff"),
    cwd: z.string(),
    sessionId: Id,
    from: CheckpointIndex,
    to: CheckpointIndex.optional(),
  }),
  /** Restore files (all, or `paths`) to their state at a checkpoint without touching the index. */
  z.object({
    name: z.literal("checkpoint.restoreFiles"),
    cwd: z.string(),
    sessionId: Id,
    index: CheckpointIndex,
    paths: z.array(z.string()).optional(),
  }),
  /** Listening localhost ports of processes started by this runner, plus `probe`d ports. */
  z.object({
    name: z.literal("ports.list"),
    probe: z.array(z.int().min(1).max(65535)).optional(),
  }),
  /**
   * Connection test of an MCP server (§12.4): start it (stdio) or reach its URL (http/sse),
   * run `initialize` and `tools/list`, then stop it. A failing server is an `ok: false` result.
   */
  z.object({
    name: z.literal("mcp.test"),
    spec: McpServerSpec,
    /** Working directory of a stdio server without its own `cwd`; the runner's home when omitted. */
    cwd: z.string().min(1).optional(),
    /** Expand `${VAR}` and `${VAR:-default}` from the runner's environment, as Claude Code does. */
    expandEnv: z.boolean(),
    /** How a stdio server's environment is built; `inherit` when omitted. */
    stdioEnv: McpStdioEnv.optional(),
    /** Default `MCP_TEST_DEFAULT_TIMEOUT_MS`. */
    timeoutMs: z.int().positive().max(MCP_TEST_MAX_TIMEOUT_MS).optional(),
  }),
  /** `fs.*` and `transfer.*` (`docs/remote-runners.md` §10), defined in `./workspace-fs`. */
  ...WorkspaceFsCommands,
]);
export type RunnerCommand = z.infer<typeof RunnerCommand>;
export type RunnerCommandName = RunnerCommand["name"];
export type RunnerCommandOf<N extends RunnerCommandName> = Extract<RunnerCommand, { name: N }>;

/** A session currently hosted by the runner. */
export const RunnerSessionInfo = z.object({
  sessionId: Id,
  providerId: ProviderId,
  state: z.enum(["idle", "running", "closing"]),
  resumeToken: z.string().nullable(),
});
export type RunnerSessionInfo = z.infer<typeof RunnerSessionInfo>;

const Empty = z.object({});

/** Result schema for each command. */
export const RunnerCommandResults = {
  "runner.status": z.object({
    sessions: z.array(RunnerSessionInfo),
    ptys: z.array(PtyId),
    journal: z.object({ lastSeq: z.int().nonnegative(), unacked: z.int().nonnegative() }),
    draining: z.boolean(),
  }),
  "runner.drain": Empty,
  "runner.configure": z.object({ mcpProxyUrl: z.string().nullable() }),
  "runner.shutdown": Empty,
  "provider.detect": z.object({
    statuses: z.array(ProviderStatus),
    /** Every provider after the refresh; set when the command asked for `waitForModels`. */
    providers: z.array(ProviderInfo).optional(),
  }),
  "provider.models": ProjectModels,
  "provider.oneShot": z.object({
    text: z.string(),
    model: z.string(),
    /** Tokens and cost the provider reported for the call, when it reports them. */
    usage: z
      .object({
        inputTokens: z.int().nonnegative(),
        outputTokens: z.int().nonnegative(),
        cacheReadTokens: z.int().nonnegative(),
        cacheWriteTokens: z.int().nonnegative(),
        costUsd: z.number().nonnegative().nullable(),
      })
      .optional(),
  }),
  "provider.fork": z.object({ resumeToken: z.string().min(1) }),
  ...ProviderHistoryCommandResults,
  "workspace.prepare": z.object({
    cwd: z.string(),
    branch: z.string().nullable(),
    created: z.boolean(),
    /** Parsed `.codefactory/project.json`, when present and valid. */
    config: ProjectConfigFile.nullable().optional(),
    /** The files `copyFiles` copied into the new worktree, relative to its root. */
    copiedFiles: z.array(z.string()).optional(),
    /** Setup commands that ran, in order (stops at the first failure). */
    setup: z
      .array(
        z.object({
          command: z.string(),
          /** Null when the command was killed (timed out) before it exited. */
          exitCode: z.int().nullable(),
          ok: z.boolean(),
          /**
           * The end of a failed command's output (at most `SETUP_TAIL_LIMIT` characters), so
           * the server can tell the agent why setup failed. Absent for commands that succeeded
           * and from older runners.
           */
          outputTail: z.string().max(SETUP_TAIL_LIMIT).optional(),
        }),
      )
      .optional(),
    /**
     * Project setup that matched none of `seenSetups`, so it did not run: its commands, and the
     * last commit that changed `.codefactory/project.json` in the workspace (short sha and subject,
     * null when git can't tell). Absent when project setup ran, or there was none.
     */
    heldSetup: z
      .object({
        commands: z.array(z.string()),
        commit: z.string().nullable(),
        subject: z.string().nullable(),
      })
      .optional(),
  }),
  "workspace.guard": z.object({
    cwd: z.string(),
    /** The commit it is at: the default branch's head as fetched. */
    head: z.string(),
    /** It was created by this call. */
    created: z.boolean(),
    /** Setup ran in this call, and how each command ended; absent when it wasn't due. */
    setup: z
      .array(
        z.object({
          command: z.string(),
          exitCode: z.int().nullable(),
          ok: z.boolean(),
          outputTail: z.string().max(SETUP_TAIL_LIMIT).optional(),
        }),
      )
      .optional(),
    /** Project setup no person has seen yet, so it did not run (`workspace.prepare`). */
    heldSetup: z.object({ commands: z.array(z.string()) }).optional(),
  }),
  "check.run": z.object({
    /** Null when it was killed (timed out, cancelled) or couldn't start. */
    exitCode: z.int().nullable(),
    timedOut: z.boolean(),
    cancelled: z.boolean(),
    durationMs: z.int().nonnegative(),
    /** The end of its combined output, at most `CHECK_OUTPUT_LIMIT` characters. */
    output: z.string().max(CHECK_OUTPUT_LIMIT),
    /** The output was longer than `output`. */
    truncated: z.boolean(),
  }),
  "check.cancel": z.object({ cancelled: z.boolean() }),
  "workspace.reset": z.object({
    /** The commit the worktree is at now. */
    head: z.string(),
    /**
     * The checkpoint taken before the reset: what was there, to get back with a restore. Absent
     * only when `whenNeeded` found nothing to reset.
     */
    checkpoint: z
      .object({ index: CheckpointIndex, ref: z.string(), commit: z.string() })
      .optional(),
    /** Whether there was anything to reset: uncommitted changes, or another commit. */
    changed: z.boolean(),
    /** How the worktree's commit stood to `ref` before; only with `keepCommitsAs`. */
    relation: WorkspaceResetRelation.optional(),
    /** With `relation: "ahead"`: how many commits the worktree has that `ref` doesn't. */
    ahead: z.int().positive().optional(),
    /** With `relation: "diverged"`: where the worktree's commit was kept before the reset. */
    setAside: z.object({ ref: z.string().min(1), commit: z.string().min(1) }).optional(),
  }),
  "workspace.remove": z.object({
    removed: z.boolean(),
    /** A forced removal deleted uncommitted changes (absent from older runners). */
    discardedChanges: z.boolean().optional(),
  }),
  "session.start": z.object({ resumeToken: z.string().nullable() }),
  "session.send": Empty,
  "session.steer": Empty,
  "session.interrupt": Empty,
  "session.compact": Empty,
  "session.respond": Empty,
  "session.stop": Empty,
  "session.configure": Empty,
  "pty.open": z.object({ pid: z.int() }),
  "pty.input": Empty,
  "pty.resize": Empty,
  "pty.close": Empty,
  "pty.attach": z.object({
    pid: z.int(),
    cols: z.int().positive(),
    rows: z.int().positive(),
    /** Bounded scrollback to replay into a fresh view. */
    scrollback: z.string(),
    exited: z.boolean(),
    exitCode: z.int().nullable(),
  }),
  ...BrowserCommandResults,
  ...BrowserFormCommandResults,
  "git.checkpoint": z.object({ ref: z.string(), commit: z.string() }),
  "git.status": z.object({
    branch: z.string().nullable(),
    ahead: z.int().nonnegative(),
    behind: z.int().nonnegative(),
    files: z.array(z.object({ path: z.string(), status: z.string() })),
  }),
  "git.unpushed": UnpushedWork,
  "git.diff": z.object({ diff: z.string(), files: z.array(DiffFileStat).optional() }),
  "git.branches": z.object({
    current: z.string().nullable(),
    defaultBranch: z.string().nullable(),
    branches: z.array(
      z.object({
        name: z.string(),
        remote: z.boolean(),
        commit: z.string(),
        upstream: z.string().nullable(),
      }),
    ),
  }),
  /** `commit` is null when there was nothing to commit. */
  "git.commit": z.object({ commit: z.string().nullable() }),
  "git.push": z.object({ remote: z.string(), branch: z.string() }),
  "checkpoint.list": z.object({
    checkpoints: z.array(
      z.object({
        index: CheckpointIndex,
        ref: z.string(),
        commit: z.string(),
        createdAt: z.string(),
      }),
    ),
  }),
  "checkpoint.diff": z.object({ diff: z.string(), files: z.array(DiffFileStat) }),
  "checkpoint.restoreFiles": z.object({
    restored: z.array(z.string()),
    deleted: z.array(z.string()),
  }),
  "ports.list": z.object({
    ports: z.array(
      z.object({
        port: z.int().min(1).max(65535),
        pid: z.int().nullable(),
        url: z.string(),
      }),
    ),
  }),
  "mcp.test": McpServerTestResult,
  ...WorkspaceFsCommandResults,
} satisfies Record<RunnerCommandName, z.ZodType>;

/** Result type of a command: `RunnerCommandResult<"session.start">`. */
export type RunnerCommandResult<N extends RunnerCommandName> = z.infer<
  (typeof RunnerCommandResults)[N]
>;
