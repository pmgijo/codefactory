import { randomBytes } from "node:crypto";
import {
  type BackendStatus,
  CODEFACTORY_VERSION,
  type Project,
  type ProjectExecutionBackend,
  type ProviderInfo,
  type Role,
  type RunnerRecord,
  type SandboxRef,
  type Session,
  sandboxAllowList,
  sandboxRefFor,
  type WorktreeCleanupOutcome,
} from "@codefactory/contracts";
import type { Db } from "../db/client";
import { findRunnerByRunnerId, listRunnerRecords } from "../events/runner-projection";
import type { RunnerHub } from "../runner/hub";
import { errorMessage, ServiceError } from "../services/errors";
import type { RunnerPort } from "../services/runner-port";
import type { SandboxAgentsService } from "./agents/service";
import { BackendError, type ExecutionBackend } from "./backend";
import { checkClone, deletedMessage, keptOutcome } from "./clone-check";
import { SANDBOX_HOME } from "./docker/args";
import { sandboxUpstreamProxy } from "./egress";
import type { PoolShape, SandboxPool } from "./pool";
import type { SandboxTrustService } from "./trust/service";

/** What sandboxes need of the runner hub: adding, finding and removing their runners. */
export type SandboxHub = Pick<RunnerHub, "add" | "remove" | "client" | "forRunnerId">;

export interface SandboxServiceDeps {
  db: Db;
  hub: SandboxHub;
  /** The Docker backend; absent where it can't be offered at all. */
  docker?: ExecutionBackend;
  /** Load the Fake provider in sandboxes' runners (when the server has it on). */
  fake: boolean;
  /** CPU and memory per sandbox (default `DEFAULT_SANDBOX_LIMITS`). */
  limits?: { cpus: number; memoryMb: number };
  /** How long a new sandbox's runner may take to answer (default 2 minutes). */
  connectTimeoutMs?: number;
  /**
   * The sandbox kill switch (`Settings.sandboxes.enabled`): off, every new session runs on this
   * machine whatever its project says. Default: on.
   */
  enabled?: () => boolean;
  /** The environment the upstream proxy of restricted sandboxes is read from (default: this process's). */
  env?: NodeJS.ProcessEnv;
  /**
   * Corporate proxy and certificates (`trust/service.ts`): the upstream proxy (with the setting)
   * and the trusted certificates each new sandbox mounts. Absent: the environment's proxy, none.
   */
  trust?: SandboxTrustService;
  /**
   * Agents through the model gateway (`agents/service.ts`): lets a provider that needs a sign-in
   * run in a container when "Agents in sandboxes" is on. Absent: only providers that need none.
   */
  agents?: SandboxAgentsService;
  /**
   * "Keep sandboxes ready" (`pool.ts`): idle sandboxes a new session takes when its own would be
   * the same. Absent, or off: every sandbox starts with its session.
   */
  pool?: SandboxPool;
  log?: (message: string) => void;
}

/**
 * Sandboxes without a backend (a server whose services were made without a runner hub): every
 * project runs locally, and nothing is added to a hub.
 */
export function noSandboxes(db: Db, runner: RunnerPort): SandboxService {
  const hub: SandboxHub = {
    add: () => {
      throw new Error("No runner hub for sandboxes");
    },
    remove: async () => undefined,
    client: () => undefined,
    forRunnerId: () => runner,
  };
  return new SandboxService({ db, hub, fake: false });
}

/** Each sandbox's CPU and memory until they are settings (`docs/remote-runners.md` §16). */
export const DEFAULT_SANDBOX_LIMITS = { cpus: 2, memoryMb: 4096 };

/** Why a provider that needs credentials can't start in a container yet (§14, phase 4b). */
export const CREDENTIALS_UNAVAILABLE =
  "Provider sign-in in containers isn't available yet (phase 4b). With a model gateway, turn on Agents in sandboxes under Settings > Docker sandboxes";

/** Why a gateway agent can't start in a container though "Agents in sandboxes" is on. */
export const AGENTS_NOT_READY =
  "Agents in sandboxes isn't ready: no model gateway was found, this agent can't use one, or setup hasn't run (Settings > Docker sandboxes)";

const NOT_GITHUB =
  "Docker sandboxes need a GitHub project: each container clones the repository from GitHub";

/** Poll until `done` or the deadline; true when `done` came true. */
async function waitFor(done: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!done()) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return true;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new BackendError(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Sandboxes for agent sessions (`docs/remote-runners.md` §8, Phase 4a): a project whose
 * `execution.backend` is `docker` gets a container of its own for each new agent session, with
 * the whole runner inside, reached through an exec link. The orchestrator, PMs and sessions
 * without a project stay on the home runner.
 */
/** How often sandboxes left unlinked because Docker wasn't running look for it again. */
const DOCKER_WAIT_MS = 60_000;

export class SandboxService {
  /** Corporate proxy and certificates, when this server offers them. */
  get trust(): SandboxTrustService | undefined {
    return this.deps.trust;
  }

  /** "Keep sandboxes ready", when this server offers it. */
  get pool(): SandboxPool | undefined {
    return this.deps.pool;
  }

  /** Agents through the model gateway, when this server offers them. */
  get agents(): SandboxAgentsService | undefined {
    return this.deps.agents;
  }

  /** Settles once the sandboxes from before a server restart are linked again (`reattach`). */
  reattached: Promise<void> = Promise.resolve();
  /** While Docker can't be reached: the next look for it (`reattach`), once a minute. */
  private dockerWait: ReturnType<typeof setTimeout> | undefined;
  private dockerWaitLogged = false;

  constructor(private readonly deps: SandboxServiceDeps) {}

  /** Every backend and whether it can be used now; for `project`, also whether it may. */
  async statuses(project?: Project, opts: { refresh?: boolean } = {}): Promise<BackendStatus[]> {
    const local: BackendStatus = {
      backend: "local",
      available: true,
      code: "ok",
      version: null,
      reason: null,
      fix: null,
    };
    return [local, await this.dockerStatus(project, opts)];
  }

  private async dockerStatus(
    project?: Project,
    opts: { refresh?: boolean } = {},
  ): Promise<BackendStatus> {
    const { docker } = this.deps;
    if (!docker) {
      return {
        backend: "docker",
        available: false,
        code: "detect_failed",
        version: null,
        reason: "Docker sandboxes are not available in this copy of CodeFactory",
        fix: null,
      };
    }
    const status = await docker.detect(opts).catch(
      (error: unknown): BackendStatus => ({
        backend: "docker",
        available: false,
        code: "detect_failed",
        version: null,
        reason: `Docker could not be checked: ${errorMessage(error)}`,
        fix: null,
      }),
    );
    if (status.available && project && project.kind !== "github") {
      return { ...status, available: false, code: "unsupported_project", reason: NOT_GITHUB };
    }
    return status;
  }

  /** Refuse switching `project` to `backend` when it can't use it, with the reason (PATCH). */
  async assertUsable(project: Project, backend: ProjectExecutionBackend): Promise<void> {
    if (backend === "local" || project.execution.backend === backend) return;
    const status = await this.dockerStatus(project, { refresh: true });
    if (!status.available) {
      const reason = [status.reason, status.fix].filter(Boolean).join(". ");
      throw new ServiceError(400, "backend_unavailable", reason || "Docker isn't available");
    }
  }

  /** Whether the kill switch lets projects use sandboxes at all. */
  get enabled(): boolean {
    return this.deps.enabled?.() ?? true;
  }

  /**
   * Whether a session of `role` in `project` would run in a sandbox: never while the kill switch
   * is off, so new sessions then start on this machine as if the project were `local`.
   */
  private sandboxed(role: Role, project: Project | null): boolean {
    return role === "agent" && project?.execution.backend === "docker" && this.enabled;
  }

  /**
   * Refuse a new session that can't run in its project's sandbox: a project that isn't on GitHub,
   * or a provider that needs credentials (none reach containers yet). A provider the home runner
   * hasn't loaded is checked again when the session starts.
   */
  assertStartable(role: Role, project: Project | null, provider: ProviderInfo | undefined): void {
    if (!project || !this.sandboxed(role, project)) return;
    if (project.kind !== "github") throw new ServiceError(400, "backend_unavailable", NOT_GITHUB);
    if (provider && !provider.capabilities.credentialFree) {
      throw new ServiceError(400, "sandbox_credentials_unavailable", CREDENTIALS_UNAVAILABLE);
    }
  }

  /**
   * Whether this start makes the session a sandbox: an agent session in a `docker` project that
   * has no runner yet. A fork stays on its source's runner, where the copied conversation is.
   */
  wants(session: Session, project: Project | null, opts: { fork?: boolean } = {}): boolean {
    return this.sandboxed(session.role, project) && !session.runnerId && !opts.fork;
  }

  /**
   * Make the session's sandbox and connect to its runner: check Docker, build the image if
   * needed, start a container, link to it and wait for the runner's handshake and MCP proxy.
   * Returns the runner's journal id, for `sessions.runnerId`. On failure, what was made is
   * removed and the error says what went wrong. `home` is the session's provider as the home
   * runner loaded it; unknown there, the sandbox's own runner decides.
   */
  async place(
    session: Session,
    project: Project,
    home: Pick<ProviderInfo, "capabilities"> | undefined,
  ): Promise<string> {
    const docker = this.deps.docker;
    const status = await this.dockerStatus(project);
    if (!docker || !status.available) {
      const reason = [status.reason, status.fix].filter(Boolean).join(". ");
      throw new ServiceError(503, "backend_unavailable", reason || "Docker isn't available");
    }
    // A provider that needs a sign-in runs in a container only through the model gateway.
    const agent =
      home && !home.capabilities.credentialFree
        ? await this.deps.agents?.placement(home)
        : undefined;
    if (home && !home.capabilities.credentialFree && !agent) {
      const why = this.deps.agents?.enabled() ? AGENTS_NOT_READY : CREDENTIALS_UNAVAILABLE;
      throw new ServiceError(400, "sandbox_credentials_unavailable", why);
    }
    // A restricted network reaches out only through an egress proxy; read its upstream (and
    // refuse one it can't use) before anything is made.
    const restricted = project.execution.network === "restricted";
    const upstreamProxy = !restricted
      ? undefined
      : this.deps.trust
        ? (await this.deps.trust.proxy())?.container
        : sandboxUpstreamProxy(this.deps.env ?? process.env);
    const trustDir = this.deps.trust?.mountDir();
    const { image } = await docker.prepare((line) => this.deps.log?.(`docker: ${line}`));
    const limits = this.deps.limits ?? DEFAULT_SANDBOX_LIMITS;
    const shape: PoolShape = {
      image,
      cpus: limits.cpus,
      memoryMb: limits.memoryMb,
      fake: this.deps.fake,
      ...(trustDir ? { trustDir } : {}),
      ...(agent ? { agentsVolume: agent.volume } : {}),
      ...(restricted
        ? {
            network: "restricted" as const,
            allowHosts: [
              ...new Set([...sandboxAllowList(project.execution), ...(agent?.hosts ?? [])]),
            ],
            ...(upstreamProxy ? { upstreamProxy } : {}),
          }
        : {}),
    };
    // A ready sandbox of the same shape when the pool has one. Once the session's sandbox is up,
    // the pool starts its next ones (never alongside it, which would slow it down).
    const pool = this.deps.pool;
    const warm = await pool?.take(shape);
    if (warm) {
      try {
        const runnerId = await this.connectFor(docker, warm.recordId, warm.ref, session, project);
        pool?.want(shape);
        return runnerId;
      } catch (error) {
        // Its runner lacks the provider: a fresh one would too.
        if (error instanceof ServiceError) throw error;
        // It went wrong in a way a fresh one may not: start the session's own, as without a pool.
        this.deps.log?.(`sandboxes: ready ${warm.ref.container} failed: ${errorMessage(error)}`);
      }
    }
    const recordId = `${session.id.slice(0, 8)}-${randomBytes(3).toString("hex")}`;
    const ref = await docker.provision({
      recordId,
      sessionId: session.id,
      projectId: project.id,
      ...shape,
    });
    const runnerId = await this.connectFor(docker, recordId, ref, session, project);
    pool?.want(shape);
    return runnerId;
  }

  /**
   * Connect a new sandbox's runner for the session, removing the sandbox when that fails or its
   * runner lacks the session's provider.
   */
  private async connectFor(
    docker: ExecutionBackend,
    recordId: string,
    ref: SandboxRef,
    session: Session,
    project: Project,
  ): Promise<string> {
    try {
      const { runnerId, providers } = await this.connect(docker, recordId, ref, session, project);
      // The sandbox's runner hosts providers that need no credentials, and with the agents volume
      // the built-in ones.
      if (!providers.includes(session.provider)) {
        throw new ServiceError(400, "sandbox_credentials_unavailable", CREDENTIALS_UNAVAILABLE);
      }
      return runnerId;
    } catch (error) {
      await this.deps.hub.remove(recordId, { deleted: true }).catch(() => undefined);
      await docker.remove(ref).catch(() => undefined);
      throw error;
    }
  }

  /** Add the sandbox's runner to the hub and wait until it is connected and configured. */
  private async connect(
    docker: ExecutionBackend,
    recordId: string,
    ref: SandboxRef,
    session: Pick<Session, "id">,
    project: Pick<Project, "id">,
  ): Promise<{ runnerId: string; providers: string[] }> {
    const client = this.addRunner(docker, recordId, ref, {
      sessionId: session.id,
      projectId: project.id,
      imageVersion: CODEFACTORY_VERSION,
    });
    const ms = this.deps.connectTimeoutMs ?? 120_000;
    await withTimeout(
      client.start(),
      ms,
      `The runner in ${ref.container} did not answer within ${Math.round(ms / 1000)} s`,
    );
    const runnerId = client.status.runnerId;
    if (!runnerId) throw new BackendError(`The runner in ${ref.container} reported no id`);
    // The MCP proxy is configured right after the handshake; the session's tools need it.
    await waitFor(() => client.mcpProxyUrl !== null, 15_000);
    return { runnerId, providers: client.status.providers.map((p) => p.id) };
  }

  private addRunner(
    docker: ExecutionBackend,
    recordId: string,
    ref: SandboxRef,
    owner: { sessionId: string | null; projectId: string | null; imageVersion: string | null },
  ) {
    return this.deps.hub.add({
      id: recordId,
      backend: docker.id,
      link: docker.openLink(ref),
      // Reached only through the link: there is no lock file on this machine to find.
      dir: SANDBOX_HOME,
      lockFile: `${SANDBOX_HOME}/runner/runner.json`,
      launch: null,
      sandboxRef: ref.container,
      projectId: owner.projectId,
      sessionId: owner.sessionId,
      imageVersion: owner.imageVersion,
    });
  }

  /**
   * After a server restart: link again to every sandbox that wasn't deleted, starting its
   * container first when it had stopped. Sessions then continue in the same container and the
   * client resumes the runner's journal from its ack position. A container that is gone marks
   * its runner deleted, so its sessions fail naming it.
   */
  reattach(): Promise<void> {
    this.reattached = this.reattachAll().catch((error: unknown) =>
      this.deps.log?.(`sandboxes: reattach failed: ${errorMessage(error)}`),
    );
    return this.reattached;
  }

  private async reattachAll(): Promise<void> {
    const docker = this.deps.docker;
    const records = listRunnerRecords(this.deps.db).filter(
      (r) => r.backend === "docker" && r.state !== "deleted" && r.sandboxRef,
    );
    let waiting = 0;
    for (const record of records) {
      if (this.deps.hub.client(record.id)) continue;
      if (!docker) {
        this.deps.log?.(`sandboxes: ${record.id} needs Docker, which this copy can't drive`);
        continue;
      }
      const ref = sandboxRefFor(record.sandboxRef as string);
      try {
        const state = await docker.state(ref);
        if (state === null) {
          this.deps.log?.(`sandboxes: ${ref.container} is gone; runner ${record.id} deleted`);
          await this.deps.hub.remove(record.id, { deleted: true });
          continue;
        }
        if (state === "exited") await docker.start(ref);
      } catch (error) {
        // Docker isn't reachable now (not running): don't link, which would retry every few
        // seconds; look again quietly once a minute and link when it is.
        if (!this.dockerWaitLogged) {
          this.deps.log?.(`sandboxes: Docker isn't reachable (${errorMessage(error)})`);
        }
        waiting++;
        continue;
      }
      const client = this.addRunner(docker, record.id, ref, record);
      client
        .start()
        .catch((error: unknown) =>
          this.deps.log?.(`sandboxes: ${record.id}: ${errorMessage(error)}`),
        );
    }
    if (waiting > 0) {
      if (!this.dockerWaitLogged) {
        this.deps.log?.(
          `sandboxes: ${waiting} container session(s) will reconnect once Docker is running`,
        );
      }
      this.dockerWaitLogged = true;
      clearTimeout(this.dockerWait);
      this.dockerWait = setTimeout(() => void this.reattach(), DOCKER_WAIT_MS);
      this.dockerWait.unref?.();
    } else {
      this.dockerWaitLogged = false;
    }
  }

  /** The live sandbox runner record of a session, if it runs in one. */
  recordFor(session: Pick<Session, "runnerId">): RunnerRecord | undefined {
    if (!session.runnerId) return undefined;
    const record = findRunnerByRunnerId(this.deps.db, session.runnerId);
    if (!record || record.home || record.backend === "local" || record.state === "deleted") {
      return undefined;
    }
    return record.sandboxRef ? record : undefined;
  }

  /**
   * Remove an archived session's sandbox: its container and volume, with the clone in it. The
   * clone is the only copy of what it hasn't pushed (#337), so uncommitted changes, unpushed
   * commits and stashes keep the sandbox unless `force`, and so does a clone that can't be
   * checked: a stopped container is started to check it, and if that fails nothing is deleted.
   * A forced removal says what it deleted. Null when the session has no sandbox.
   */
  async release(
    session: Session,
    opts: { force: boolean },
  ): Promise<WorktreeCleanupOutcome | null> {
    const record = this.recordFor(session);
    if (!record) return null;
    const docker = this.deps.docker;
    if (!docker) {
      return { status: "failed", message: "Docker sandboxes can't be removed by this copy" };
    }
    const ref = sandboxRefFor(record.sandboxRef as string);
    const check = await checkClone({
      runner: this.deps.hub.forRunnerId(session.runnerId as string),
      docker,
      ref,
      cwd: session.cwd,
      // Forced: what is connected is checked, to say what is deleted; nothing is started for it.
      wakeMs: opts.force ? 0 : (this.deps.connectTimeoutMs ?? 120_000),
    });
    if (!opts.force) {
      const kept = keptOutcome(check);
      if (kept) {
        this.deps.log?.(
          `sandboxes: kept ${ref.container} of session ${session.id}: ${kept.message}`,
        );
        return kept;
      }
    }
    try {
      await this.deps.hub.remove(record.id);
      await docker.remove(ref);
    } catch (error) {
      return { status: "failed", message: errorMessage(error) };
    }
    await this.deps.hub.remove(record.id, { deleted: true });
    const deleted = deletedMessage(check);
    this.deps.log?.(
      `sandboxes: removed ${ref.container} with session ${session.id}${deleted ? ` (${deleted})` : ""}`,
    );
    return {
      status: "removed",
      message: deleted,
      ...(check.kind === "work" ? { unpushed: check.work } : {}),
    };
  }
}
