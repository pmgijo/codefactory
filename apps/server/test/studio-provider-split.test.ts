import type { StudioJobProviders } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { currentUnit, dialOfJob, inUnit, modelFor } from "../src/services/studio/job-dials";
import { eachDialed, eachPaced, Pace } from "../src/services/studio/parity-pace";
import { ProviderSplit } from "../src/services/studio/provider-split";
import { isBudgetError } from "../src/services/utility";

const dial = (claude: [boolean, number], copilot: [boolean, number]): StudioJobProviders => ({
  claude: { on: claude[0], calls: claude[1] },
  copilot: { on: copilot[0], calls: copilot[1] },
});

describe("the compare's calls over two providers", () => {
  it("spreads calls up to each provider's number", () => {
    const split = new ProviderSplit(() => dial([true, 2], [true, 1]));
    expect(split.total()).toBe(3);
    const taken = [split.take(), split.take(), split.take()];
    expect(taken.filter((p) => p === "claude")).toHaveLength(2);
    expect(taken.filter((p) => p === "copilot")).toHaveLength(1);
  });

  it("never uses a provider switched off", () => {
    const split = new ProviderSplit(() => dial([false, 6], [true, 4]));
    expect(split.allowed()).toEqual(["copilot"]);
    expect([split.take(), split.take()]).toEqual(["copilot", "copilot"]);
  });

  it("hands a provider's share to the other while it is out of budget", () => {
    let down = true;
    const split = new ProviderSplit(
      () => dial([true, 3], [true, 1]),
      (p) => down && p === "claude",
    );
    const four = [split.take(), split.take(), split.take(), split.take()];
    expect(four.every((p) => p === "copilot")).toBe(true);
    down = false;
    for (const p of four) if (p) split.release(p);
    expect(split.take()).toBe("claude");
  });

  it("tells a budget error from a short rate limit", () => {
    expect(isBudgetError("Portkey: budget limit exceeded for this workspace")).toBe(true);
    expect(isBudgetError("insufficient_quota")).toBe(true);
    expect(isBudgetError("429 Too Many Requests")).toBe(false);
  });
});

describe("which dial a call belongs to, and its model", () => {
  it("keeps every other call routed as before", () => {
    expect(dialOfJob("studio.parity")).toBe("compare");
    expect(dialOfJob("studio.contract")).toBe("compare");
    expect(dialOfJob("studio.parity.work")).toBeNull();
    expect(dialOfJob("studio.codebase")).toBe("readNew");
    expect(dialOfJob("studio.legacy")).toBe("readOld");
    expect(dialOfJob("studio.legacy.match")).toBeNull();
    expect(dialOfJob("studio.breakdown")).toBe("plan");
    expect(dialOfJob("studio.vision")).toBeNull();
  });

  it("uses Haiku for reading and checking on either provider, and the settings' choice first", () => {
    expect(modelFor("copilot", "checking", [])).toEqual({
      provider: "copilot",
      model: "claude-haiku-4.5",
    });
    expect(modelFor("claude", "checking", [])).toEqual({ provider: "claude", model: "haiku" });
    expect(modelFor("copilot", "judgement", [])).toEqual({ provider: "copilot", model: null });
    const set = [{ provider: "claude", model: "sonnet" }];
    expect(modelFor("claude", "judgement", set)).toEqual(set[0]);
  });
});

describe("pieces side by side as the dial says", () => {
  it("starts more when the dial goes up, and throws the first error once the rest are done", async () => {
    let lanes = 1;
    let most = 0;
    let now = 0;
    let wake = () => {};
    const gates: (() => void)[] = [];
    const run = eachDialed(
      [1, 2, 3, 4],
      () => lanes,
      () =>
        new Promise<void>((r) => {
          now += 1;
          most = Math.max(most, now);
          gates.push(() => {
            now -= 1;
            r();
          });
        }),
      (w) => {
        wake = w;
      },
    );
    expect(now).toBe(1);
    lanes = 3;
    wake();
    expect(now).toBe(3);
    let over = false;
    void run.then(() => {
      over = true;
    });
    while (!over) {
      gates.shift()?.();
      await new Promise((r) => setImmediate(r));
    }
    expect(most).toBe(3);
    await expect(
      eachDialed(
        [1, 2],
        () => 2,
        async (n) => {
          if (n === 1) throw new Error("boom");
        },
      ),
    ).rejects.toThrow("boom");
  });
});

describe("a capability's calls stay on one provider", () => {
  it("sticks, balances new capabilities, and spills over only when full or down", () => {
    let down = false;
    const split = new ProviderSplit(
      () => dial([true, 2], [true, 2]),
      (p) => down && p === "claude",
    );
    const a = split.take("a");
    const b = split.take("b");
    expect(a).not.toBe(b);
    expect(split.take("a")).toBe(a);
    expect(split.providerOf("a")).toBe(a);
    // Its provider is full: the next call spills to the other.
    expect(split.take("a")).toBe(b);
    for (const p of [a, b, a, b]) if (p) split.release(p);
    // Its provider is down: it moves over for good.
    down = true;
    const moved = split.take(a === "claude" ? "a" : "b");
    expect(moved).toBe("copilot");
    expect(split.providerOf(a === "claude" ? "a" : "b")).toBe("copilot");
  });
});

describe("a capability's provider shows from its start", () => {
  it("is given as it starts, and its calls then go there", () => {
    const split = new ProviderSplit(() => dial([true, 4], [true, 4]));
    const given = split.assign("compare:c1");
    expect(given).not.toBeNull();
    expect(split.providerOf("compare:c1")).toBe(given);
    expect(split.take("compare:c1")).toBe(given);
  });
});

describe("calls woken by another capability", () => {
  it("still belong to their own capability", async () => {
    const pace = new Pace(() => 1);
    const seen: [string, string | undefined][] = [];
    const gates: (() => void)[] = [];
    const runOf = (unit: string) =>
      inUnit(unit, () =>
        eachPaced(
          [1, 2],
          pace,
          () => false,
          async () => {
            seen.push([unit, currentUnit()]);
            await new Promise<void>((r) => gates.push(r));
            return false;
          },
        ),
      );
    const runs = [runOf("a"), runOf("b")];
    while (seen.length < 4) {
      gates.shift()?.();
      await new Promise((r) => setImmediate(r));
    }
    while (gates.length) gates.shift()?.();
    await Promise.all(runs);
    expect(seen.every(([unit, now]) => unit === now)).toBe(true);
  });
});
