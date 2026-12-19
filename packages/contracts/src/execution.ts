import { z } from "zod";
import { Id } from "./common";

/**
 * Execution backends (`docs/remote-runners.md` §5): where a project's agent sessions run. The
 * server's `ExecutionBackend` makes, starts, stops and removes sandboxes and opens a link to the
 * runner inside one; these are the shapes that cross its boundary and the API.
 */

/**
 * Where a project's new agent sessions run (`Project.execution.backend`):
 * - `local`: worktrees on this machine, run by the home runner (the default);
 * - `docker`: a container of its own per session, with the whole runner inside, cloning the
 *   repository there. Experimental: GitHub projects only, and only providers that need no
 *   credentials (`ProviderCapabilities.credentialFree`) until credentials reach containers.
 */
export const ProjectExecutionBackend = z.enum(["local", "docker"]);
export type ProjectExecutionBackend = z.infer<typeof ProjectExecutionBackend>;

/**
 * What a Docker sandbox may reach on the network (`Project.execution.network`,
 * `docs/remote-runners.md` §5.2 "Restricted network"):
 * - `open`: the default bridge network, with the whole internet (as before this setting);
 * - `restricted`: an internal network whose only way out is an egress proxy of its own, which
 *   lets through only HTTPS (and plain HTTP) to the hosts on the allow-list
 *   (`DEFAULT_SANDBOX_ALLOW_HOSTS` plus the project's `allowHosts`). Everything else is refused.
 */
export const SandboxNetwork = z.enum(["open", "restricted"]);
export type SandboxNetwork = z.infer<typeof SandboxNetwork>;

const HOST_LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HOST_PATTERN = new RegExp(`^(\\*\\.)?${HOST_LABEL}(\\.${HOST_LABEL})+$`);

/**
 * One allow-list entry: a host name (`registry.npmjs.org`) or every subdomain of one
 * (`*.example.com`, which doesn't match `example.com` itself). Lower case, at least two labels
 * and a top-level label with a letter in it, so no scheme, port, path or IP address. Entered values are trimmed and lower-cased first.
 */
export const SandboxHostPattern = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .refine((value) => HOST_PATTERN.test(value) && /[a-z]/.test(value.split(".").at(-1) ?? ""), {
    message: "Use a host name such as registry.example.com, or *.example.com for its subdomains",
  });
export type SandboxHostPattern = z.infer<typeof SandboxHostPattern>;

/**
 * The hosts a restricted sandbox always reaches: GitHub (clone, fetch, push and release
 * downloads), the public npm registry, and the model APIs of the supported agents. A project adds
 * its own (an internal registry mirror, for example) with `allowHosts`.
 */
export const DEFAULT_SANDBOX_ALLOW_HOSTS: readonly string[] = [
  "github.com",
  "api.github.com",
  "codeload.github.com",
  "objects.githubusercontent.com",
  "registry.npmjs.org",
  "api.anthropic.com",
  "api.githubcopilot.com",
  "*.githubcopilot.com",
];

/** The allow-list a project's restricted sandboxes get: the defaults, then its own hosts. */
export function sandboxAllowList(execution: Pick<ProjectExecution, "allowHosts">): string[] {
  return [...new Set([...DEFAULT_SANDBOX_ALLOW_HOSTS, ...(execution.allowHosts ?? [])])];
}

/** Whether `host` (any case, an optional trailing dot) is on `allow`. IP literals never are. */
export function sandboxHostAllowed(host: string, allow: readonly string[]): boolean {
  const name = host.trim().toLowerCase().replace(/\.$/, "");
  if (!name || name.includes(":") || /^[0-9.]+$/.test(name)) return false;
  return allow.some((entry) => {
    const pattern = entry.trim().toLowerCase();
    if (pattern.startsWith("*."))
      return name.endsWith(pattern.slice(1)) && name !== pattern.slice(2);
    return name === pattern;
  });
}

/**
 * A project's execution settings. Defaults to `local`, so projects from before it still parse.
 * The network fields are absent until set, and absent means what it meant before them: an `open`
 * network and no extra hosts.
 */
export const ProjectExecution = z.object({
  backend: ProjectExecutionBackend.default("local"),
  /** What its Docker sandboxes may reach; ignored for `local`. Absent is `open`. */
  network: SandboxNetwork.optional(),
  /** Hosts a `restricted` sandbox may reach besides `DEFAULT_SANDBOX_ALLOW_HOSTS`. */
  allowHosts: z.array(SandboxHostPattern).max(50).optional(),
});
export type ProjectExecution = z.infer<typeof ProjectExecution>;

/**
 * Why a backend can or can't be used:
 * - `ok`: it can be used;
 * - `not_found`: its tool isn't installed (no `docker` on PATH);
 * - `daemon_down`: the tool is there but its daemon can't be reached;
 * - `too_old`: the daemon is older than CodeFactory supports;
 * - `unsupported_project`: the project can't use it (Docker needs a GitHub project to clone);
 * - `detect_failed`: anything else; `reason` says what.
 */
export const BackendStatusCode = z.enum([
  "ok",
  "not_found",
  "daemon_down",
  "too_old",
  "unsupported_project",
  "detect_failed",
]);
export type BackendStatusCode = z.infer<typeof BackendStatusCode>;

/** Whether a backend is available on this machine, with the reason and the fix when not. */
export const BackendStatus = z.object({
  backend: ProjectExecutionBackend,
  available: z.boolean(),
  code: BackendStatusCode,
  /** The backend's version (Docker Engine's), when known. */
  version: z.string().nullable(),
  /** Why it isn't available, safe to show; null when it is. */
  reason: z.string().nullable(),
  /** What the user can do about it; null when there is nothing to do. */
  fix: z.string().nullable(),
});
export type BackendStatus = z.infer<typeof BackendStatus>;

/** `GET /api/execution/backends`: every backend and whether it can be used now. */
export const ExecutionBackendsResponse = z.object({ backends: z.array(BackendStatus) });
export type ExecutionBackendsResponse = z.infer<typeof ExecutionBackendsResponse>;

/** What to make a sandbox for: one agent session's runner (`ExecutionBackend.provision`). */
export const SandboxSpec = z.object({
  /** The runner record the sandbox serves (`runners.id`). */
  recordId: Id,
  sessionId: Id,
  projectId: Id,
  /** The image to run, e.g. `codefactory-runner:0.7.2`. */
  image: z.string().min(1),
  /** CPU limit, in CPUs. */
  cpus: z.number().positive(),
  /** Memory limit, in MiB. */
  memoryMb: z.int().positive(),
  /** Load the scripted Fake provider in the sandbox's runner (development and tests). */
  fake: z.boolean().default(false),
  /** What the sandbox may reach; absent is `open`. */
  network: SandboxNetwork.optional(),
  /** The full allow-list of a `restricted` sandbox (defaults included); ignored when `open`. */
  allowHosts: z.array(SandboxHostPattern).optional(),
  /**
   * An HTTP(S) proxy a `restricted` sandbox's egress proxy sends its traffic through (a
   * corporate proxy), as `http://host:port`. Never holds credentials: the server refuses a proxy
   * URL with a user name or password rather than put it in a container's command.
   */
  upstreamProxy: z.string().optional(),
  /**
   * This machine's folder of certificates a person chose to trust (`sandbox-trust.ts`), mounted
   * read-only into the sandbox. Absent: none.
   */
  trustDir: z.string().optional(),
  /**
   * The agents volume (`sandbox-agents.ts`) mounted read-only, for a session whose agent runs
   * through the model gateway. Its runner then loads the built-in providers. Absent: only
   * providers that need no sign-in.
   */
  agentsVolume: z.string().optional(),
});
export type SandboxSpec = z.infer<typeof SandboxSpec>;

/**
 * The backend's handle on a sandbox. Holds names only, never a credential. The runner record
 * keeps the container's name (`RunnerRecord.sandboxRef`), from which the backend finds the rest
 * again after a server restart (`sandboxRefFor`).
 */
export const SandboxRef = z.object({
  backend: z.literal("docker"),
  /** The container's name. */
  container: z.string().min(1),
  /** The named volume holding the runner's home and its clones. */
  volume: z.string().min(1),
});
export type SandboxRef = z.infer<typeof SandboxRef>;

/** The named volume of a Docker sandbox, from its container's name. */
export function sandboxVolumeName(container: string): string {
  return `${container}-data`;
}

/**
 * A restricted sandbox's egress proxy container and internal network, from its container's name.
 * An open sandbox has neither; removing one that isn't there is no error.
 */
export function sandboxEgressName(container: string): string {
  return `${container}-egress`;
}
export function sandboxNetworkName(container: string): string {
  return `${container}-net`;
}

/** A Docker sandbox's reference from the container name kept on its runner record. */
export function sandboxRefFor(container: string): SandboxRef {
  return { backend: "docker", container, volume: sandboxVolumeName(container) };
}

/**
 * Work that exists only in a clone (#337, `docs/remote-runners.md` §5.2): what the runner's
 * `git.unpushed` finds. A container's clone is the only copy of it, so archive keeps the
 * container and its volume while any of it is there, unless forced.
 */
export const UnpushedWork = z.object({
  /** The checked-out branch; null when HEAD is detached. */
  current: z.string().nullable(),
  /** Files with uncommitted changes, untracked ones included. */
  uncommitted: z.int().nonnegative(),
  /**
   * Local branches with commits their upstream doesn't contain, or, for a branch that was never
   * pushed (or whose upstream is gone), commits no remote branch has. Commits made on a detached
   * HEAD that no branch holds are listed as `HEAD`.
   */
  branches: z.array(z.object({ name: z.string(), commits: z.int().positive() })),
  /** Entries in `git stash list`. */
  stashes: z.int().nonnegative(),
});
export type UnpushedWork = z.infer<typeof UnpushedWork>;

/** Whether a clone has anything `UnpushedWork` would lose. */
export function hasUnpushedWork(work: UnpushedWork): boolean {
  return work.uncommitted > 0 || work.branches.length > 0 || work.stashes > 0;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * `UnpushedWork` in a few words, for messages: "2 unpushed commits on codefactory/fix, uncommitted
 * changes in 3 files and 1 stash". Empty when there is nothing.
 */
export function describeUnpushedWork(work: UnpushedWork): string {
  const parts = work.branches.map(
    (b) =>
      `${plural(b.commits, "unpushed commit")} on ${b.name === "HEAD" ? "a detached HEAD" : b.name}`,
  );
  if (work.uncommitted > 0)
    parts.push(`uncommitted changes in ${plural(work.uncommitted, "file")}`);
  if (work.stashes > 0) parts.push(plural(work.stashes, "stash", "stashes"));
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/**
 * A sandbox's state: `running`, `exited` (stopped or crashed; `start` brings it back) or
 * `other` (being created, paused, restarting, dead).
 */
export const SandboxState = z.enum(["running", "exited", "other"]);
export type SandboxState = z.infer<typeof SandboxState>;

/** One of this install's sandboxes, as `ExecutionBackend.list` finds them by their labels. */
export const SandboxSummary = z.object({
  container: z.string().min(1),
  volume: z.string().nullable(),
  sessionId: z.string().nullable(),
  projectId: z.string().nullable(),
  /** The runner record it serves. */
  recordId: z.string().nullable(),
  /** The CodeFactory version it was made by. */
  version: z.string().nullable(),
  state: SandboxState,
});
export type SandboxSummary = z.infer<typeof SandboxSummary>;
