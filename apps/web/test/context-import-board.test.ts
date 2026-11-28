import type { ContextImportView } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import {
  type ImportBoard,
  type ImportCard,
  importBoard,
  importSessionIds,
  spendText,
  spendTitle,
} from "@/components/context-import/board";
import type { SessionInfo } from "@/components/factory-view/stages";
import { demoImport, MOCK_IMPORT_SPEND } from "@/lib/api/mock/context-import-demo";

/**
 * The import view's board (§12.7): every topic of a site import placed on the stage it is in,
 * with its agent and what it is doing, and what waits on a person in its own lane.
 */

const PENDING = ["regulatory/responsible-lending/serviceability", "security/pii-handling"];

function view(over: Partial<ContextImportView["import"]> = {}): ContextImportView {
  return {
    import: { ...demoImport("p1"), ...over },
    spend: MOCK_IMPORT_SPEND,
    pendingDrafts: PENDING,
  };
}

const session = (over: Partial<SessionInfo> = {}): SessionInfo => ({
  status: "running",
  progress: null,
  provider: "Claude Code",
  model: "sonnet",
  ...over,
});

const places = (board: ImportBoard) =>
  Object.fromEntries(
    Object.entries(board.stages).map(([id, cards]) => [id, cards.map((c) => c.id)]),
  );

function cardOf(board: ImportBoard, id: string): ImportCard {
  const found = Object.values(board.stages)
    .flat()
    .find((c) => c.id === id);
  if (!found) throw new Error(`no card ${id}`);
  return found;
}

/** The demo import with its writing topic waiting for an agent. */
const queuedTopics = () =>
  demoImport("p1").topics.map((t) => (t.id === "t4" ? { ...t, run: null } : t));

describe("import board", () => {
  it("places every topic on its stage, with its agent, what it does and what it cost", () => {
    const sessions = new Map<string, SessionInfo>([
      ["import-writer-4", session({ progress: "Reading p4" })],
      ["import-checker-3", session({ provider: "Other", model: null })],
    ]);
    const board = importBoard(view(), sessions);
    // A failed topic stays on the stage it failed in.
    expect(places(board)).toEqual({
      collect: ["collect"],
      plan: ["plan"],
      write: ["t4", "t5"],
      check: ["t3"],
      review: ["t1", "t2"],
    });
    // The agent's own progress line when it reported one, else what the stage does.
    expect(cardOf(board, "t4")).toMatchObject({
      state: "running",
      activity: "Reading p4",
      agent: "Claude Code · sonnet",
      spend: { usd: 0.06 },
    });
    expect(cardOf(board, "t3")).toMatchObject({
      state: "running",
      activity: "Comparing the draft with its pages",
      agent: "Other",
    });
    expect(cardOf(board, "collect")).toMatchObject({ state: "waiting", activity: "5 pages saved" });
    expect(cardOf(board, "plan").activity).toBe("5 topics planned, 1 page left out");
    expect(cardOf(board, "t5")).toMatchObject({ state: "failed", need: { kind: "retry" } });
    expect(board.working).toBe(2);
  });

  it("puts what waits on a person in the lane, most pressing first", () => {
    const board = importBoard(view(), new Map());
    expect(board.needsYou.map((c) => [c.id, c.need?.kind])).toEqual([
      ["t2", "review_failed"],
      ["t5", "retry"],
      ["t1", "review"],
    ]);
    expect(board.needsYou[0]).toMatchObject({ state: "person", activity: "Check failed" });

    // A decided draft, or one no longer in the folder, doesn't wait.
    const decided = demoImport("p1").topics.map((t) =>
      t.id === "t1" ? { ...t, decision: "approved" as const } : t,
    );
    const after = importBoard(
      { ...view({ topics: decided }), pendingDrafts: ["security/pii-handling"] },
      new Map(),
    );
    expect(after.needsYou.map((c) => c.id)).toEqual(["t2", "t5"]);
    expect(cardOf(after, "t1")).toMatchObject({
      state: "waiting",
      activity: "Approved",
      need: null,
    });
  });

  it("shows an agent's question, a waiting topic and a stopped import for what they are", () => {
    const asking = importBoard(
      view(),
      new Map([["import-writer-4", session({ status: "waiting" })]]),
    );
    expect(asking.needsYou[0]).toMatchObject({ id: "t4", need: { kind: "answer" } });

    const waiting = importBoard(view({ topics: queuedTopics() }), new Map());
    expect(cardOf(waiting, "t4")).toMatchObject({
      state: "waiting",
      activity: "Waiting for a free agent",
    });

    const stopped = importBoard(
      view({
        state: "stopped",
        reason: "Budget reached: $3.05 of $3.00",
        resumeTo: "working",
        topics: queuedTopics(),
      }),
      new Map(),
    );
    expect(stopped.needsYou[0]).toMatchObject({
      id: "import",
      need: { kind: "resume" },
      activity: "Budget reached: $3.05 of $3.00",
    });
    // Nothing runs while it is stopped, and a failed topic is retried only after resuming.
    expect(stopped.working).toBe(0);
    expect(stopped.stages.write.map((c) => [c.id, c.activity, c.need])).toEqual([
      ["t4", "Stopped", null],
      ["t5", "The writer stopped 3 times without submitting a draft", null],
    ]);
  });

  it("shows only the collector while pages are being collected", () => {
    const collecting = importBoard(
      view({
        state: "collecting",
        topics: [],
        skipped: [],
        run: { sessionId: "import-collector", turns: 0, since: new Date().toISOString() },
      }),
      new Map([["import-collector", session({ status: "starting" })]]),
    );
    expect(places(collecting)).toEqual({
      collect: ["collect"],
      plan: [],
      write: [],
      check: [],
      review: [],
    });
    expect(cardOf(collecting, "collect")).toMatchObject({
      state: "running",
      activity: "Starting",
      detail: "5 pages of at most 8",
    });
  });

  it("names every session it reads and says honestly what a figure covers", () => {
    expect(importSessionIds(demoImport("p1")).sort()).toEqual([
      "import-checker-3",
      "import-collector",
      "import-planner",
      "import-writer-4",
    ]);
    expect(spendText({ usd: 0.42, tokens: 9000, turns: 3, unpricedTurns: 0 })).toBe("$0.42");
    expect(spendText({ usd: 0.042, tokens: 900, turns: 1, unpricedTurns: 0 })).toBe("$0.042");
    // A provider that reports no cost and has no price: no figure is made up.
    const unpriced = { usd: 0, tokens: 12_400, turns: 2, unpricedTurns: 2 };
    expect(spendText(unpriced)).toBe("Not priced");
    expect(spendTitle(unpriced)).toBe("2 turns · 12k tokens · 2 turns not priced");
  });
});
