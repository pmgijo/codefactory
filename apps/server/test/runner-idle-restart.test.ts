import { describe, expect, it } from "vitest";
import { IDLE_RESTART_AFTER_MS, RunnerIdleRestart } from "../src/runner/idle-restart";

const START = Date.parse("2026-12-23T00:00:00.000Z");

function env(opts: {
  upMs?: number;
  on?: boolean;
  busy?: boolean;
  sessions?: Array<{ state: "idle" | "running" | "closing" }>;
  ptys?: string[];
  launched?: boolean;
}) {
  const restarts: string[] = [];
  const idle = new RunnerIdleRestart({
    enabled: () => opts.on ?? true,
    busy: () => opts.busy ?? false,
    now: () => START + (opts.upMs ?? IDLE_RESTART_AFTER_MS),
    runner: {
      runnerStartedAt: () => (opts.launched === false ? undefined : new Date(START).toISOString()),
      request: (async () => ({
        sessions: opts.sessions ?? [],
        ptys: opts.ptys ?? [],
        journal: { lastSeq: 0, unacked: 0 },
        draining: false,
      })) as never,
      restartRunner: async (reason?: string) => {
        restarts.push(reason ?? "");
      },
    },
  });
  return { idle, restarts };
}

describe("restarting an idle runner after a long uptime", () => {
  it("restarts once the runner has been up 6 hours with nothing to do", async () => {
    const e = env({ sessions: [{ state: "idle" }] });
    expect(await e.idle.check()).toBe(true);
    expect(e.restarts).toEqual(["Idle after 6 hours up"]);
  });

  it("waits while work runs or is queued, a terminal is open, or it isn't up long enough", async () => {
    const cases = [
      env({ upMs: IDLE_RESTART_AFTER_MS - 60_000 }),
      env({ busy: true }),
      env({ sessions: [{ state: "running" }] }),
      env({ ptys: ["pty-1"] }),
      env({ on: false }),
      env({ launched: false }),
    ];
    for (const e of cases) {
      expect(await e.idle.check()).toBe(false);
      expect(e.restarts).toEqual([]);
    }
  });
});
