import {
  DiskCleanupResult,
  DiskStatus,
  type DiskStatus as DiskStatusType,
} from "@codefactory/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { serverOrigin, useClient } from "@/lib/api";
import { createFetcher } from "@/lib/api/http";
import { useConnectionStore } from "@/stores/connection";

/** The `/api/disk` endpoints (§9): free space and cleaning up finished worktrees. */
export interface DiskApi {
  status(): Promise<DiskStatusType>;
  cleanup(sessionIds: string[]): Promise<DiskCleanupResult>;
}

function createHttpDiskApi(origin: string): DiskApi {
  const http = createFetcher(origin, () => useConnectionStore.getState().setAuth("unauthorized"));
  return {
    status: () => http.get("/disk", (v) => DiskStatus.parse(v)),
    cleanup: (sessionIds) =>
      http.call("POST", "/disk/cleanup", { sessionIds }, (v) => DiskCleanupResult.parse(v)),
  };
}

const GB = 1024 ** 3;

/** The mock client's disk: low, with three finished worktrees to review. */
function createMockDiskApi(): DiskApi {
  let candidates: DiskStatusType["candidates"] = [
    {
      sessionId: "mock-disk-1",
      projectId: "mock-project",
      title: "Add dark mode to settings",
      reason: "pr_merged",
      prNumber: 42,
      idleDays: 3,
      sizeBytes: 2.4 * GB,
    },
    {
      sessionId: "mock-disk-2",
      projectId: "mock-project",
      title:
        "Fix flaky login test in apps/web/e2e/auth/login-with-sso-and-remember-me.spec.ts that times out on CI under load",
      reason: "pr_closed",
      prNumber: 38,
      idleDays: 9,
      sizeBytes: 1.1 * GB,
    },
    {
      sessionId: "mock-disk-3",
      projectId: "mock-project",
      title: "Explore caching options",
      reason: "idle",
      prNumber: null,
      idleDays: 14,
      sizeBytes: null,
    },
  ];
  let free = 12 * GB;
  return {
    status: async () => ({
      path: "~/.codefactory/wt",
      freeBytes: free,
      totalBytes: 500 * GB,
      low: free < 20 * GB,
      thresholds: { minFreeBytes: 20 * GB, minFreePercent: 10 },
      candidates,
      candidatesBytes: candidates.reduce((n, c) => n + (c.sizeBytes ?? 0), 0),
      measuring: candidates.some((c) => c.sizeBytes === null),
      checkedAt: new Date().toISOString(),
    }),
    cleanup: async (ids) => {
      const removed = candidates.filter((c) => ids.includes(c.sessionId));
      const freed = removed.reduce((n, c) => n + (c.sizeBytes ?? 0), 0);
      candidates = candidates.filter((c) => !ids.includes(c.sessionId));
      free += freed;
      return {
        removed: removed.map((c) => ({ sessionId: c.sessionId, freedBytes: c.sizeBytes })),
        kept: [],
        freedBytes: freed,
      };
    },
  };
}

let httpApi: DiskApi | undefined;
let mockApi: DiskApi | undefined;

function useDiskApi(): DiskApi {
  const client = useClient();
  if (client.kind === "mock") {
    mockApi ??= createMockDiskApi();
    return mockApi;
  }
  httpApi ??= createHttpDiskApi(serverOrigin);
  return httpApi;
}

/**
 * Free space and the finished worktrees. Checked every few minutes; while sizes are still being
 * measured, sooner, so the total fills in.
 */
export function useDiskStatus() {
  const api = useDiskApi();
  return useQuery({
    queryKey: ["disk"],
    queryFn: () => api.status(),
    refetchInterval: (q) => (q.state.data?.measuring ? 5_000 : 5 * 60_000),
    staleTime: 30_000,
  });
}

export function useDiskCleanup() {
  const api = useDiskApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sessionIds: string[]) => api.cleanup(sessionIds),
    onSettled: () => qc.invalidateQueries({ queryKey: ["disk"] }),
  });
}
