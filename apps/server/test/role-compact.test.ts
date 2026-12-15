import type { Session, Usage } from "@codefactory/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  carryOverNote,
  compactBeforeWake,
  ROLE_COMPACT_TOKENS,
  RoleContext,
  type RoleContextDeps,
} from "../src/services/orchestration/role-compact";
import { sampleSession } from "./helpers";

describe("compactBeforeWake", () => {
  it("is over the cap from the threshold, not under it or with no reported context", () => {
    expect(compactBeforeWake({ contextTokens: ROLE_COMPACT_TOKENS })).toBe(true);
    expect(compactBeforeWake({ contextTokens: ROLE_COMPACT_TOKENS - 1 })).toBe(false);
    expect(compactBeforeWake({})).toBe(false);
    expect(compactBeforeWake(null)).toBe(false);
  });

  it("uses half the window when that is smaller", () => {
    expect(compactBeforeWake({ contextTokens: 50_000, contextWindow: 100_000 })).toBe(true);
    expect(compactBeforeWake({ contextTokens: 49_999, contextWindow: 100_000 })).toBe(false);
  });
});

describe("carryOverNote", () => {
  it("carries the latest messages, the last reply and the notes", () => {
    const note = carryOverNote({
      userMessages: ["use pnpm", "keep PR #7 open"],
      lastReply: "Started the audit.",
      notes: "# Decisions\n- squash merges",
    });
    expect(note).toContain("- use pnpm");
    expect(note).toContain("- keep PR #7 open");
    expect(note).toContain("Your last reply: Started the audit.");
    expect(note).toContain("- squash merges");
    expect(note.startsWith("<codefactory_carry_over>")).toBe(true);
  });
});

describe("RoleContext (the size policy before a notice wake)", () => {
  const role = { ...sampleSession, id: "pm1", role: "pm", projectId: "p1" } as Session;
  const fresh = { ...role, id: "pm2" } as Session;
  const setup = (usage: Usage, over: Partial<RoleContextDeps> = {}) => {
    const deps = {
      usage: () => usage,
      workInFlight: () => false,
      compact: vi.fn(async () => undefined),
      startFresh: vi.fn(async () => fresh),
      carryOver: () => ({ userMessages: ["remember X"], lastReply: null, notes: null }),
      ...over,
    };
    return { deps, context: new RoleContext(deps) };
  };
  const big = { contextTokens: ROLE_COMPACT_TOKENS };

  it("does nothing under the cap", async () => {
    const { deps, context } = setup({ contextTokens: 1_000 });
    expect(await context.prepare(role)).toEqual({ action: "none", session: role });
    expect(deps.compact).not.toHaveBeenCalled();
    expect(deps.startFresh).not.toHaveBeenCalled();
  });

  it("starts an idle role fresh over the cap, carrying its context over", async () => {
    const { deps, context } = setup(big);
    const out = await context.prepare(role);
    expect(out.action).toBe("reset");
    expect(out.session).toBe(fresh);
    expect(out.action === "reset" && out.carry).toContain("remember X");
    expect(deps.compact).not.toHaveBeenCalled();
  });

  it("only compacts over the cap while work is in flight", async () => {
    const { deps, context } = setup(big, { workInFlight: () => true });
    expect((await context.prepare(role)).action).toBe("compacting");
    expect(deps.compact).toHaveBeenCalledWith("pm1");
    expect(deps.startFresh).not.toHaveBeenCalled();
  });

  it("lets the wake go to the session as it is when the reset or compaction fails", async () => {
    const failing = setup(big, {
      startFresh: vi.fn(async () => {
        throw new Error("refused");
      }),
    });
    expect(await failing.context.prepare(role)).toEqual({ action: "none", session: role });
    const busy = setup(big, {
      workInFlight: () => true,
      compact: vi.fn(async () => {
        throw new Error("unsupported");
      }),
    });
    expect(await busy.context.prepare(role)).toEqual({ action: "none", session: role });
  });
});
