import { tmpdir } from "node:os";
import type { RunnerEvent, SessionOptions } from "@codefactory/contracts";
import { FakeProvider, ProviderRegistry, type ProviderSession } from "@codefactory/providers";
import { afterEach, describe, expect, it } from "vitest";
import { SessionHost } from "../src/session-host";
import { waitUntil } from "./helpers";

const options: SessionOptions = {
  sessionId: "s1",
  role: "agent",
  cwd: tmpdir(),
  autonomy: "auto",
  mcpServers: [],
  additionalDirectories: [],
  planMode: false,
};

/** A Fake whose turns never end on their own and ignore Stop: a wedged agent. */
class WedgedFake extends FakeProvider {
  override async openSession(opts: SessionOptions): Promise<ProviderSession> {
    const session = await super.openSession(opts);
    return new Proxy(session, {
      get(target, key) {
        if (key === "interrupt") return async () => {};
        // The approval the Fake waits on is hidden, so the turn looks stuck, not waiting.
        if (key === "events") return hideRequests(target.events);
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }
}

async function* hideRequests(events: ProviderSession["events"]): ProviderSession["events"] {
  for await (const event of events) {
    const item = "item" in event ? event.item : undefined;
    if (item?.kind !== "approval_request") yield event;
  }
}

let host: SessionHost | undefined;
afterEach(async () => {
  await host?.closeAll();
  host = undefined;
});

function setup(provider: FakeProvider) {
  const events: RunnerEvent[] = [];
  const clock = { now: 1_000_000 };
  host = new SessionHost(new ProviderRegistry([provider]), (e) => events.push(e), {
    now: () => clock.now,
    sleep: async () => {},
  });
  const exits = () =>
    events.filter(
      (e) => e.kind === "session.process" && e.state === "exited" && e.sessionId === "s1",
    );
  const start = () =>
    (host as SessionHost).start({
      name: "session.start",
      sessionId: "s1",
      providerId: "fake",
      options,
      checkpoints: false,
    });
  const send = (text: string) =>
    (host as SessionHost).send({
      name: "session.send",
      sessionId: "s1",
      input: { text, attachments: [] },
    });
  const state = () => (host as SessionHost).list()[0]?.state;
  /** The Fake has raised its approval request (the pump has seen it). */
  const asked = () =>
    events.some(
      (e) => e.kind === "agent" && "item" in e.event && e.event.item.kind === "approval_request",
    );
  return { clock, exits, start, send, state, asked };
}

const MINUTE = 60_000;

describe("idle agents", () => {
  it("closes the agent of a session with no turn running once it has been quiet long enough", async () => {
    const { clock, exits, start, send, state } = setup(new FakeProvider());
    await start();
    await send("hello");
    await waitUntil(() => state() === "idle");

    clock.now += 29 * MINUTE;
    await (host as SessionHost).sweep();
    expect(state()).toBe("idle");

    clock.now += 2 * MINUTE;
    await (host as SessionHost).sweep();
    await waitUntil(() => exits().length === 1);
    // The server keeps the session as it was: only `idle` leaves its status alone.
    expect(exits()[0]).toMatchObject({ reason: "idle" });
    expect((host as SessionHost).list()).toEqual([]);
  });

  it("keeps every agent when the limit is 0", async () => {
    const { clock, exits, start, send, state } = setup(new FakeProvider());
    (host as SessionHost).configureLimits({
      idleReapMinutes: 0,
      stuckTurnMinutes: 0,
      killGraceSeconds: 15,
      restartWhenIdle: true,
    });
    await start();
    await send("hello");
    await waitUntil(() => state() === "idle");
    clock.now += 24 * 60 * MINUTE;
    await (host as SessionHost).sweep();
    expect(exits()).toEqual([]);
  });
});

describe("stuck turns", () => {
  it("leaves a turn that waits on the user alone, however long it takes", async () => {
    const { clock, exits, start, send, state, asked } = setup(new FakeProvider());
    await start();
    await send("wait for me [approval]");
    await waitUntil(asked);
    clock.now += 600 * MINUTE;
    await (host as SessionHost).sweep();
    expect(state()).toBe("running");
    expect(exits()).toEqual([]);
  });

  it("closes the agent of a turn that is silent and ignores the interrupt", async () => {
    const { clock, exits, start, send, state } = setup(new WedgedFake());
    await start();
    await send("hang [approval]");
    await waitUntil(() => state() === "running");

    clock.now += 29 * MINUTE;
    await (host as SessionHost).sweep();
    expect(exits()).toEqual([]);

    clock.now += 2 * MINUTE;
    await (host as SessionHost).sweep();
    await waitUntil(() => exits().length === 1);
    expect(exits()[0]).toMatchObject({ reason: "idle" });
  });
});
