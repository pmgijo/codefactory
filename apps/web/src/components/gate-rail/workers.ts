import type { GateTrailStep, ProviderInfo } from "@codefactory/contracts";
import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { type CodeFactoryClient, useClient } from "@/lib/api";
import { useSessionLookups, useSnapshotData } from "@/lib/queries";

/** What the gate rail shows about a step's worker, read from its session. */
export interface RailWorker {
  /** The provider's id, for its mark. */
  providerId: string;
  /** The provider's display name, else its id. */
  provider: string;
  model: string | null;
  /** When its turn in progress started; null when it isn't in a turn. */
  turnStartedAt: string | null;
}

const noProviders: ProviderInfo[] = [];

/** When the session's turn in progress started, from its latest turn; null when none runs. */
async function runningTurnStart(client: CodeFactoryClient, sessionId: string) {
  const snap = await client.getSessionSnapshot(sessionId, { turns: 1 });
  const root = snap.session.rootThreadId;
  const running = snap.turns
    .filter((t) => t.status === "running" && (!root || t.threadId === root))
    .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
  return running[0]?.startedAt ?? null;
}

/**
 * The workers of a trail by session id: each session's provider and model (from the snapshot,
 * or fetched by id when it is archived out of it) and, while it is in a turn, when that turn
 * started. Nothing here depends on what the work is.
 */
export function useRailWorkers(trail: readonly GateTrailStep[]): ReadonlyMap<string, RailWorker> {
  const client = useClient();
  const ids = useMemo(
    () => [...new Set(trail.flatMap((s) => (s.sessionId ? [s.sessionId] : [])))],
    [trail],
  );
  const sessions = useSessionLookups(ids);
  const providers = useSnapshotData((s) => s.runner.providers, noProviders);
  const running = ids.filter((id) => sessions.get(id)?.status === "running");
  const turns = useQueries({
    queries: running.map((id) => ({
      queryKey: ["gate-rail-turn", id] as const,
      queryFn: () => runningTurnStart(client, id),
      retry: false,
      // A later turn of the same session starts from nothing, not from this turn's start.
      gcTime: 0,
    })),
  });
  const startKey = running.map((id, i) => `${id}=${turns[i]?.data ?? ""}`).join("\n");
  return useMemo(() => {
    const names = new Map(providers.map((p) => [p.id, p.displayName]));
    const starts = new Map(
      startKey
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const cut = line.indexOf("=");
          return [line.slice(0, cut), line.slice(cut + 1) || null] as const;
        }),
    );
    const found = new Map<string, RailWorker>();
    for (const [id, s] of sessions)
      found.set(id, {
        providerId: s.provider,
        provider: names.get(s.provider) ?? s.provider,
        model: s.model,
        turnStartedAt: starts.get(id) ?? null,
      });
    return found;
  }, [sessions, providers, startKey]);
}
