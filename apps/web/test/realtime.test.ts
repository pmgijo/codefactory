import type { RunnerConnectionStatus, Snapshot, UiServerMessage } from "@codefactory/contracts";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CodeFactoryClient } from "@/lib/api/client";
import { createMockClient } from "@/lib/api/mock";
import { snapshotKey } from "@/lib/queries";
import { startRealtime } from "@/lib/realtime";
import { useConnectionStore } from "@/stores/connection";

let stop: (() => void) | undefined;
afterEach(() => stop?.());

/** A client with a real snapshot whose live messages the test sends. */
async function liveClient() {
  const snapshot = await createMockClient().getSnapshot();
  let push: (msg: UiServerMessage) => void = () => {};
  const client = {
    getSnapshot: async () => snapshot,
    subscribe: (_fromSeq: number, onMessage: (msg: UiServerMessage) => void) => {
      push = onMessage;
      return () => {};
    },
    onConnectionChange: () => () => {},
  } as unknown as CodeFactoryClient;
  return { snapshot, client, push: (msg: UiServerMessage) => push(msg) };
}

describe("realtime runner status", () => {
  it("applies a live runner update to the snapshot the pickers read", async () => {
    const { snapshot, client, push } = await liveClient();
    const queryClient = new QueryClient();
    stop = startRealtime(client, queryClient);
    await expect
      .poll(() => queryClient.getQueryData<Snapshot>(snapshotKey)?.seq)
      .toBe(snapshot.seq);

    const runner: RunnerConnectionStatus = {
      ...snapshot.runner,
      state: "connected",
      providers: [
        {
          id: "codex",
          displayName: "Codex",
          capabilities: snapshot.runner.providers[0]?.capabilities ?? ({} as never),
          models: [
            {
              id: "gpt-6.1-sol",
              label: "GPT-6.1-Sol",
              efforts: ["low", "medium", "high", "xhigh", "max"],
              isDefault: true,
            },
          ],
        },
      ],
    };
    push({ type: "runner", runner });

    const cached = queryClient.getQueryData<Snapshot>(snapshotKey);
    expect(cached?.runner.providers[0]?.models.map((m) => m.id)).toEqual(["gpt-6.1-sol"]);
    expect(cached?.sessions).toBe(snapshot.sessions);
    expect(useConnectionStore.getState().runner).toEqual(runner);
  });
});

describe("realtime without the server", () => {
  it("keeps trying to load the snapshot, and subscribes once the server answers", async () => {
    const snapshot = await createMockClient().getSnapshot();
    vi.useFakeTimers();
    try {
      let up = false;
      const getSnapshot = vi.fn(async () => {
        if (!up) throw new Error("fetch failed");
        return snapshot;
      });
      const subscribe = vi.fn(() => () => {});
      const client = {
        getSnapshot,
        subscribe,
        onConnectionChange: () => () => {},
      } as unknown as CodeFactoryClient;
      useConnectionStore.setState({ auth: "unknown" });
      const queryClient = new QueryClient();
      stop = startRealtime(client, queryClient);
      await vi.advanceTimersByTimeAsync(0);
      expect(useConnectionStore.getState().socket).toBe("closed");
      await vi.advanceTimersByTimeAsync(3_000);
      expect(getSnapshot.mock.calls.length).toBeGreaterThan(1);
      expect(subscribe).not.toHaveBeenCalled();

      up = true;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(queryClient.getQueryData<Snapshot>(snapshotKey)?.seq).toBe(snapshot.seq);
      expect(subscribe).toHaveBeenCalledWith(snapshot.seq, expect.any(Function));
    } finally {
      vi.useRealTimers();
    }
  });
});
