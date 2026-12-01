import type {
  GithubConnection,
  ProviderInfo,
  RunnerConnectionStatus,
  SetupCheck,
} from "@codefactory/contracts";
import { useQuery } from "@tanstack/react-query";
import { providerAvailability } from "@/components/composer/model-picker/logic";
import { useClient } from "./api";
import { useSetupStatus, useSnapshot } from "./queries";

/** The agents step of Home's Get started (§13): which providers the runner reports can run. */
export interface AgentReadiness {
  /** At least one provider that needs a real sign-in can start sessions. */
  done: boolean;
  /** Setup detection has answered, so `ready` and `notReady` are known. */
  checked: boolean;
  /** The runner is connected and has reported its providers. */
  runnerConnected: boolean;
  ready: ProviderInfo[];
  notReady: { provider: ProviderInfo; reason: string }[];
}

/**
 * Readiness from the runner's providers and the setup checks. A provider that runs without any
 * sign-in (`capabilities.credentialFree`, the scripted Fake provider) doesn't count: it can't do
 * real work. Before the checks answer nothing counts, so the step never ticks early.
 */
export function agentReadiness(
  runner: RunnerConnectionStatus | undefined,
  checks: readonly SetupCheck[] | undefined,
): AgentReadiness {
  const runnerConnected = runner?.state === "connected";
  const providers = runnerConnected
    ? runner.providers.filter((p) => !p.capabilities.credentialFree)
    : [];
  const checked = checks !== undefined;
  const ready: ProviderInfo[] = [];
  const notReady: AgentReadiness["notReady"] = [];
  for (const provider of providers) {
    const a = providerAvailability(provider.id, checks);
    if (a.ready) ready.push(provider);
    else notReady.push({ provider, reason: a.reason ?? "Not ready" });
  }
  return {
    done: checked && ready.length > 0,
    checked,
    runnerConnected,
    ready: checked ? ready : [],
    notReady,
  };
}

/** Where a fresh install stands, from live data only (never a stored flag). */
export interface SetupProgress {
  /** The snapshot has loaded, so `projects` is real. */
  loaded: boolean;
  projects: number;
  agents: AgentReadiness;
  /** Null until GitHub's status has answered. */
  github: GithubConnection | null;
}

export const githubConnectionKey = ["github", "connection"] as const;

/**
 * Setup progress for Home: projects from the snapshot, agents from the runner and the setup
 * checks, GitHub from its connection status (refreshed by GitHub events). `enabled` is false
 * while the server can't be reached; turning it back on refetches what failed.
 */
export function useSetupProgress(enabled: boolean): SetupProgress {
  const client = useClient();
  const { data: snapshot } = useSnapshot();
  const setup = useSetupStatus({ staleTime: 60_000, enabled });
  const github = useQuery({
    queryKey: githubConnectionKey,
    queryFn: () => client.github.connection(),
    enabled,
  });
  return {
    loaded: snapshot !== undefined,
    projects: snapshot?.projects.length ?? 0,
    agents: agentReadiness(snapshot?.runner, setup.data?.checks),
    github: github.data ?? null,
  };
}
