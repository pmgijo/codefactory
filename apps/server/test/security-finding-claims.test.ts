import type { AutomationRun, FactoryItem, Session } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { type ClaimSources, claimedKeys, findingClaims } from "../src/services/security/claims";

/**
 * One list of which findings a fix holds (`docs/security-issues.md`), read by the factory's
 * findings intake, the "Fix security issues" automations and the Security tab: so a finding one
 * of them is fixing is never handed to another, and the tab shows who holds it.
 */

const NOW = new Date("2026-12-12T10:00:00.000Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const ref = (id: string) => ({ source: "snyk" as const, id });

const item = (id: string, stage: FactoryItem["stage"], over: Partial<FactoryItem> = {}) =>
  ({
    id,
    title: `Snyk: ${id}`,
    stage,
    findings: [ref(`${id}-f`)],
    pr: null,
    builderSessionId: null,
    updatedAt: daysAgo(1),
    finishedAt: null,
    ...over,
  }) as unknown as FactoryItem;

const session = (id: string, over: Partial<Session> = {}) =>
  ({
    id,
    title: `Fix ${id}`,
    purpose: `Fix ${id}`,
    status: "idle",
    pr: null,
    archivedAt: null,
    updatedAt: daysAgo(1),
    ...over,
  }) as unknown as Session;

const sources = (over: Partial<ClaimSources> = {}): ClaimSources => ({
  factoryItems: () => [],
  runs: () => [],
  fixSessions: () => [],
  session: () => undefined,
  ...over,
});

const keys = (src: ClaimSources) =>
  findingClaims(src, "p1", NOW)
    .map((c) => `${c.holder}:${c.id}:${c.state}`)
    .sort();

describe("finding claims", () => {
  it("holds a factory batch's findings in flight and for the window after it ends", () => {
    const pr = { number: 7, url: "https://github.com/o/r/pull/7", state: "open" as const };
    const src = sources({
      factoryItems: () => [
        item("building", "building"),
        item("watching", "watching", { pr }),
        item("merged", "merged", { finishedAt: daysAgo(3) }),
        item("failed", "failed", { finishedAt: daysAgo(13) }),
        item("old", "merged", { finishedAt: daysAgo(15) }),
        item("rejected", "rejected"),
        item("none", "building", { findings: [] }),
      ],
    });
    expect(keys(src)).toEqual([
      "factory:building-f:working",
      "factory:failed-f:failed",
      "factory:merged-f:merged",
      "factory:watching-f:pr_open",
    ]);
  });

  it("shows a finding a builder left on purpose, and lets a rejected batch's go at once", () => {
    const left = {
      ...ref("merged-left"),
      seen: "",
      outcome: "left" as const,
      reason: "no fixed version",
    };
    const src = sources({
      factoryItems: () => [
        item("merged", "merged", {
          finishedAt: daysAgo(2),
          findings: [ref("merged-f"), ref("merged-left")],
          findingResults: [left],
        }),
        item("rejected", "rejected", { finishedAt: daysAgo(1) }),
      ],
    });
    expect(keys(src)).toEqual(["factory:merged-f:merged", "factory:merged-left:left"]);
  });

  it("holds a run's findings while its session works or its PR is open or merged", () => {
    const merged = session("s-merged", {
      pr: { number: 3, url: "https://github.com/o/r/pull/3", state: "merged" },
    });
    const live = session("s-live", { status: "running" });
    const archived = session("s-archived", { status: "running", archivedAt: daysAgo(0) });
    const byId: Record<string, Session> = {
      "s-merged": merged,
      "s-live": live,
      "s-archived": archived,
    };
    const src = sources({
      runs: () =>
        [
          {
            id: "r1",
            status: "running",
            sessionId: null,
            findings: [ref("a")],
            startedAt: daysAgo(0),
          },
          {
            id: "r2",
            status: "completed",
            sessionId: "s-merged",
            findings: [ref("b")],
            startedAt: daysAgo(2),
            finishedAt: daysAgo(1),
          },
          {
            id: "r3",
            status: "completed",
            sessionId: null,
            findings: [ref("c")],
            startedAt: daysAgo(2),
          },
          {
            id: "r4",
            status: "running",
            sessionId: "s-live",
            findings: [ref("d")],
            startedAt: daysAgo(0),
          },
          {
            id: "r5",
            status: "running",
            sessionId: "s-archived",
            findings: [ref("e")],
            startedAt: daysAgo(1),
          },
          {
            id: "r6",
            status: "running",
            sessionId: "s-gone",
            findings: [ref("f")],
            startedAt: daysAgo(1),
          },
        ] as unknown as AutomationRun[],
      session: (id) => byId[id],
    });
    expect(keys(src)).toEqual([
      "automation:a:working",
      "automation:b:merged",
      "automation:d:working",
    ]);
  });

  it("holds a fix session's findings until it's archived, or for the window once merged", () => {
    const pr = (state: "open" | "merged" | "closed") => ({
      number: 1,
      url: "https://github.com/o/r/pull/1",
      state,
    });
    const src = sources({
      fixSessions: () => [
        { session: session("open"), findings: [ref("open")] },
        { session: session("pr", { pr: pr("open") }), findings: [ref("pr")] },
        {
          session: session("merged", { pr: pr("merged"), archivedAt: daysAgo(1) }),
          findings: [ref("merged")],
        },
        { session: session("archived", { archivedAt: daysAgo(1) }), findings: [ref("archived")] },
        { session: session("failed", { status: "failed" }), findings: [ref("failed")] },
        {
          session: session("stale", { pr: pr("merged"), updatedAt: daysAgo(20) }),
          findings: [ref("stale")],
        },
      ],
    });
    expect(keys(src)).toEqual([
      "session:failed:failed",
      "session:merged:merged",
      "session:open:working",
      "session:pr:pr_open",
    ]);
  });

  it("gives the keys others must skip, leaving out the asker's own", () => {
    const src = sources({
      factoryItems: () => [item("b", "building")],
      fixSessions: () => [{ session: session("s"), findings: [ref("x")] }],
    });
    const claims = findingClaims(src, "p1", NOW);
    expect([...claimedKeys(claims)].sort()).toEqual(["snyk:b-f", "snyk:x"]);
    expect([...claimedKeys(claims, "factory")]).toEqual(["snyk:x"]);
  });
});
