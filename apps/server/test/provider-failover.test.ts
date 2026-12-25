import type {
  GatewayConfig,
  ProviderDown,
  RawEventEnvelope,
  Session,
  UserInput,
} from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { FACTORY_STARTER } from "../src/services/factory/starter";
import {
  failoverCheck,
  keyFingerprint,
  limitProbe,
  probeGateway,
  RejectedKeys,
} from "../src/services/providers/failover-check";
import { GOOD_CHECKS, ProviderHealth } from "../src/services/providers/failover-health";
import { AgentFailover } from "../src/services/sessions/failover";
import { sampleSession } from "./helpers";

const T0 = Date.parse("2026-12-20T10:00:00.000Z");
const BOTH = ["claude", "copilot"];

function health(opts: { on?: boolean; check?: (d: ProviderDown) => Promise<boolean> } = {}) {
  let now = T0;
  const s = { on: opts.on ?? true };
  const h = new ProviderHealth({
    enabled: () => s.on,
    check: opts.check ?? (async () => true),
    now: () => now,
  });
  return {
    h,
    s,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const live: ProviderHealth[] = [];
afterEach(() => {
  for (const h of live.splice(0)) h.stop();
});

describe("which provider failover uses", () => {
  it("changes nothing while the switch is off", () => {
    const { h } = health({ on: false });
    live.push(h);
    h.markDown("claude", "limit", "Budget limit exceeded");
    expect(h.isDown("claude")).toBe(false);
    expect(h.substitute("claude", BOTH)).toBe("claude");
    expect(h.status()).toEqual({ enabled: false, down: [] });
  });

  it("starts new work on the other provider while one is down, never on one not loaded", () => {
    const { h } = health();
    live.push(h);
    h.markDown("claude", "key", "401 invalid api key");
    expect(h.substitute("claude", BOTH)).toBe("copilot");
    expect(h.substitute("claude", ["claude"])).toBe("claude");
    expect(h.fallbackFor("copilot", BOTH)).toBeUndefined();
    expect(h.substitute("codex", ["codex", ...BOTH])).toBe("codex");
  });

  it("brings a provider back after two good checks in a row, and a bad one starts over", async () => {
    const results = [true, false, true, true];
    const { h, advance } = health({ check: async () => results.shift() ?? false });
    live.push(h);
    h.markDown("copilot", "signin", "not signed in");
    await h.runChecks();
    expect(h.isDown("copilot")).toBe(true); // nothing due yet
    for (let i = 0; i < 4 && h.isDown("copilot"); i++) {
      advance(5 * 60_000);
      await h.runChecks();
    }
    expect(GOOD_CHECKS).toBe(2);
    expect(results).toHaveLength(0);
    expect(h.isDown("copilot")).toBe(false);
  });

  it("waits longer before the first check when the same failure comes back soon", () => {
    const { h, advance } = health();
    live.push(h);
    h.markDown("claude", "unreachable", "503");
    const first = Date.parse(h.status().down[0]?.nextCheckAt ?? "");
    h.markUp("claude", "checks passed");
    advance(10 * 60_000);
    h.markDown("claude", "unreachable", "503");
    const second = Date.parse(h.status().down[0]?.nextCheckAt ?? "") - 10 * 60_000;
    expect(second - T0).toBeGreaterThan(first - T0);
  });
});

describe("the checks send no prompt", () => {
  const gateway: GatewayConfig = {
    kind: "portkey",
    url: "https://gw.example.com/v1",
    apiKey: "k2",
  };
  const down = (over: Partial<ProviderDown> = {}): ProviderDown => ({
    provider: "claude",
    reason: "key",
    message: "401",
    since: new Date(T0).toISOString(),
    retryAt: null,
    nextCheckAt: new Date(T0).toISOString(),
    goodChecks: 0,
    ...over,
  });

  it("asks the gateway only for its model list", async () => {
    const seen: string[] = [];
    const fetchOk = (async (url: string) => {
      seen.push(url);
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    expect(await probeGateway(gateway, fetchOk)).toBe(true);
    expect(seen).toEqual(["https://gw.example.com/v1/models"]);
    const status = (code: number) =>
      (async () => new Response("", { status: code })) as unknown as typeof fetch;
    expect(await probeGateway(gateway, status(401))).toBe(false);
    expect(await probeGateway(gateway, status(503))).toBe(false);
    expect(await probeGateway(gateway, status(404))).toBeNull();
    const offline = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    expect(await probeGateway(gateway, offline)).toBeNull();
  });

  it("probes a limit with one real one-token call: 412 or 429 is still limited", async () => {
    const seen: { url: string; body: string }[] = [];
    const answer = (code: number) =>
      (async (url: string, init: RequestInit) => {
        seen.push({ url, body: String(init.body) });
        return new Response("", { status: code });
      }) as unknown as typeof fetch;
    const probe = (code: number) => limitProbe(async () => gateway, answer(code))(down());
    expect(await probe(200)).toBe("ok");
    expect(await probe(412)).toBe("limited");
    expect(await probe(429)).toBe("limited");
    expect(await probe(401)).toBe("unknown");
    expect(seen[0]?.url).toBe("https://gw.example.com/v1/messages");
    expect(JSON.parse(seen[0]?.body ?? "{}")).toMatchObject({ max_tokens: 1 });
    expect(await limitProbe(async () => undefined)(down())).toBe("unknown");
  });

  it("counts a new key as fixed when the gateway can't be reached from here", async () => {
    const offline = (async () => {
      throw new Error("proxy");
    }) as unknown as typeof fetch;
    const rejected = new RejectedKeys(async () => ({ ...gateway, apiKey: "k1" }));
    await rejected.remember("claude");
    expect(rejected.get("claude")).toBe(keyFingerprint("k1"));
    const check = failoverCheck({
      gateway: async () => gateway,
      rejectedKey: (p) => rejected.get(p),
      runner: { request: async () => ({ statuses: [] }) } as never,
      fetch: offline,
      now: () => T0,
    });
    expect(await check(down())).toBe(true);
    expect(await check(down({ reason: "limit" }))).toBe(false);
  });

  it("asks the CLI without models when there is no gateway", async () => {
    const asked: unknown[] = [];
    const check = failoverCheck({
      gateway: async () => undefined,
      rejectedKey: () => undefined,
      runner: {
        request: async (cmd: unknown) => {
          asked.push(cmd);
          return {
            statuses: [
              { providerId: "copilot", installed: true, loggedIn: true, loginExpiresAt: null },
            ],
          };
        },
      } as never,
      now: () => T0,
    });
    expect(await check(down({ provider: "copilot", reason: "signin" }))).toBe(true);
    expect(asked).toEqual([
      { name: "provider.detect", providerId: "copilot", refreshModels: false },
    ]);
  });
});

/** An agent session's failover, with a scripted store, runner and session service. */
function failoverEnv(
  opts: {
    gateway?: boolean;
    loaded?: string[];
    on?: boolean;
    factory?: boolean;
    /** An earlier failover already moved the work to this session. */
    continuation?: string;
    /** The session is a review of this source (no branch of its own). */
    reviewOf?: string;
  } = {},
) {
  const { h } = health({ on: opts.on ?? true });
  live.push(h);
  let listener: ((events: RawEventEnvelope[]) => void) | undefined;
  const appended: RawEventEnvelope[] = [];
  let session: Session = {
    ...sampleSession,
    id: "s1",
    role: "agent",
    provider: "claude",
    rootThreadId: "t1",
    status: "failed",
    branch: opts.reviewOf ? null : "work",
    ...(opts.reviewOf
      ? {
          forkedFrom: { sessionId: opts.reviewOf, checkpoint: null, kind: "review", inPlace: true },
        }
      : {}),
    ...(opts.factory ? { startedBy: FACTORY_STARTER } : {}),
  } as Session;
  const calls: string[] = [];
  const failover = new AgentFailover({
    store: {
      subscribe: (fn: (events: RawEventEnvelope[]) => void) => {
        listener = fn;
        return () => undefined;
      },
      append: (events: unknown[]) => {
        appended.push(...(events as RawEventEnvelope[]));
        return [] as never;
      },
    } as never,
    repo: {
      find: () => ({ session }) as never,
      update: (_id: string, fn: (s: Session) => Session) => {
        session = fn(session);
        return session;
      },
    } as never,
    health: h,
    runnerFor: () =>
      ({
        request: async (cmd: { name: string }) => {
          calls.push(cmd.name);
          return {};
        },
        providers: () => (opts.loaded ?? BOTH).map((id) => ({ id })),
      }) as never,
    usesGateway: async () => opts.gateway ?? false,
    send: async (_id: string, input: UserInput) => {
      calls.push(`send: ${input.text}`);
    },
    handoff: async (_id, req) => {
      calls.push(`handoff to ${req.provider}`);
      return { sessionId: "s2" };
    },
    review: async (sourceId, req) => {
      calls.push(`review ${sourceId} on ${req.provider}`);
      return { sessionId: "s3" };
    },
    release: (id) => calls.push(`release ${id}`),
    continuation: () =>
      opts.continuation ? ({ id: opts.continuation, provider: "copilot" } as Session) : undefined,
    lastRequest: () => ({ text: "Verify every element of the worksheet", attachments: [] }),
  });
  failover.start();
  const fail = (kind: string, message = "boom", turnId = "u1") =>
    listener?.([
      {
        type: "agent.turn.failed",
        sessionId: "s1",
        payload: { type: "turn.failed", threadId: "t1", turnId, error: { kind, message } },
      } as never,
    ]);
  const notices = () =>
    appended.map(
      (e) => (e.payload as { item?: { data?: { action?: string } } }).item?.data?.action,
    );
  return { failover, fail, calls, notices, health: h, session: () => session };
}

describe("an agent session whose provider fails", () => {
  it("reloads a rejected gateway key once and continues, then moves to Copilot", async () => {
    const env = failoverEnv({ gateway: true });
    env.fail("auth", "401 Invalid API key");
    expect(env.failover.isTaken("s1")).toBe(true);
    await env.failover.idle();
    expect(env.calls).toEqual([
      "session.stop",
      "send: The previous turn stopped (the model gateway rejected the key); continue where you left off.",
    ]);
    expect(env.failover.isTaken("s1")).toBe(false);
    env.fail("auth", "401 Invalid API key", "u2");
    await env.failover.idle();
    expect(env.calls.at(-1)).toBe("handoff to copilot");
    expect(env.notices()).toEqual(["key_reloaded", "handed_off"]);
    expect(env.session().status).toBe("stopped");
    expect(env.health.substitute("claude", BOTH)).toBe("copilot");
  });

  it("moves straight to Copilot on a usage limit or gateway budget", async () => {
    const env = failoverEnv({ gateway: true });
    env.fail("usage_limit", "API Error: 429 Budget limit exceeded");
    await env.failover.idle();
    expect(env.calls).toEqual(["handoff to copilot"]);
    expect(env.failover.isTaken("s1")).toBe(true);
  });

  it("starts a review again on Copilot, since a review has no branch to hand off", async () => {
    const env = failoverEnv({ gateway: true, reviewOf: "source" });
    env.fail("usage_limit", "API Error: 412 Budget limit exceeded");
    await env.failover.idle();
    expect(env.calls).toEqual(["review source on copilot"]);
    expect(env.notices()).toEqual(["handed_off"]);
    expect(env.session().status).toBe("stopped");
  });

  it("moves to Copilot when the organization's settings block Claude here", async () => {
    const env = failoverEnv();
    env.fail(
      "setup",
      "Your organization's settings block Claude Code here: --mcp-config is disabled",
    );
    await env.failover.idle();
    expect(env.calls).toEqual(["handoff to copilot"]);
    expect(env.notices()).toEqual(["handed_off"]);
    expect(env.health.substitute("claude", BOTH)).toBe("copilot");
  });

  it("gives the session back when the other provider isn't there", async () => {
    const env = failoverEnv({ loaded: ["claude"] });
    env.fail("usage_limit");
    await env.failover.idle();
    expect(env.calls).toEqual(["release s1"]);
    expect(env.notices()).toEqual(["no_fallback"]);
    expect(env.failover.isTaken("s1")).toBe(false);
  });

  it("only reloads a factory session's rejected key; moving its work is the factory's", async () => {
    const env = failoverEnv({ factory: true, gateway: true });
    env.fail("usage_limit");
    await env.failover.idle();
    expect(env.calls).toEqual([]);
    expect(env.failover.isTaken("s1")).toBe(false);
    env.fail("auth", "401 Invalid API key", "u2");
    // The factory waits while the key is reloaded (`FactorySessions.failoverBusy`).
    expect(env.failover.isTaken("s1")).toBe(true);
    await env.failover.idle();
    expect(env.calls).toEqual([
      "session.stop",
      "send: The previous turn stopped (the model gateway rejected the key); continue where you left off.",
    ]);
    // Rejected again: given back to the factory, which backs the provider off and moves the work.
    env.fail("auth", "401 Invalid API key", "u3");
    await env.failover.idle();
    expect(env.calls.at(-1)).toBe("release s1");
    expect(env.failover.isTaken("s1")).toBe(false);
    expect(env.health.isDown("claude")).toBe(false);
    env.failover.onGaveUp("s1", "t1", "u4", { kind: "transient", message: "502" });
    await env.failover.idle();
    expect(env.calls.at(-1)).toBe("release s1");
  });

  it("sends the failed request to the session an earlier failover moved the work to", async () => {
    // The person reopened the stopped Claude session and asked again: no second hand-off.
    const env = failoverEnv({ continuation: "s9" });
    env.fail("usage_limit", "412 Portkey Usage Limits Policy exceeded");
    await env.failover.idle();
    expect(env.calls).toEqual(["send: Verify every element of the worksheet"]);
    expect(env.notices()).toEqual(["handed_off"]);
    expect(env.session().status).toBe("stopped");
  });

  it("does nothing while the switch is off", async () => {
    const env = failoverEnv({ on: false, gateway: true });
    env.fail("auth");
    env.fail("usage_limit");
    await env.failover.idle();
    expect(env.calls).toEqual([]);
    expect(env.failover.isTaken("s1")).toBe(false);
  });

  it("leaves a transient failure to the automatic retry until it gives up", async () => {
    const env = failoverEnv();
    env.fail("transient");
    await env.failover.idle();
    expect(env.calls).toEqual([]);
    env.failover.onGaveUp("s1", "t1", "u1", { kind: "transient", message: "502" });
    await env.failover.idle();
    expect(env.calls).toEqual(["handoff to copilot"]);
  });
});
