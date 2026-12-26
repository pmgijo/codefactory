import type { Session } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { makeSession } from "@/lib/api/mock/fixtures/helpers";
import {
  MAX_OPEN_SESSIONS,
  nextWaiting,
  rememberSession,
  splitPanels,
  stripTabs,
  tabAfterClose,
  tabNews,
  waitingCount,
} from "@/lib/session-tabs";

/** The session strip under the top bar (§13): which tabs show, in what order, and where to go. */

const at = (minutesAgo: number) => new Date(Date.UTC(2026, 10, 29, 12, 0) - minutesAgo * 60_000);
const session = (
  id: string,
  status: Session["status"],
  minutesAgo = 0,
  extra: Partial<Session> = {},
): Session =>
  makeSession({
    id,
    projectId: "p-1",
    role: "agent",
    status,
    provider: "claude",
    workKey: `task:${id}`,
    purpose: id,
    updatedAt: at(minutesAgo).toISOString(),
    ...extra,
  });
const ids = (tabs: { session: Session }[]) => tabs.map((t) => t.session.id);

describe("remembering visited sessions", () => {
  it("adds a session once, at the end", () => {
    expect(rememberSession(["a", "b"], "c")).toEqual(["a", "b", "c"]);
    expect(rememberSession(["a", "b"], "a")).toEqual(["a", "b"]);
  });

  it("drops the oldest past the cap", () => {
    const full = Array.from({ length: MAX_OPEN_SESSIONS }, (_, i) => `s${i}`);
    const next = rememberSession(full, "new");
    expect(next).toHaveLength(MAX_OPEN_SESSIONS);
    expect(next[0]).toBe("s1");
    expect(next.at(-1)).toBe("new");
  });
});

describe("the strip's tabs", () => {
  it("keeps the order you opened sessions in, then adds what waits on you, longest first", () => {
    const sessions = [
      session("a", "running"),
      session("b", "idle"),
      session("w-new", "waiting", 5),
      session("w-old", "waiting", 90),
    ];
    const tabs = stripTabs(sessions, ["b", "a"]);
    expect(ids(tabs)).toEqual(["b", "a", "w-old", "w-new"]);
    expect(tabs.map((t) => t.waiting)).toEqual([false, false, true, true]);
  });

  it("marks a visited session that now waits, without listing it twice", () => {
    const tabs = stripTabs([session("a", "waiting"), session("b", "idle")], ["a", "b"]);
    expect(ids(tabs)).toEqual(["a", "b"]);
    expect(tabs[0]?.waiting).toBe(true);
  });

  it("lights a tab whose agent finished or failed after you last looked, until you look", () => {
    const seen = at(10).toISOString();
    expect(tabNews(session("a", "idle", 2), seen)).toBe("done");
    expect(tabNews(session("a", "completed", 2), seen)).toBe("done");
    expect(tabNews(session("a", "failed", 2), seen)).toBe("failed");
    // Seen since, still working, never seen, or needing you instead: no news.
    expect(tabNews(session("a", "idle", 20), seen)).toBeNull();
    expect(tabNews(session("a", "running", 2), seen)).toBeNull();
    expect(tabNews(session("a", "idle", 2), undefined)).toBeNull();
    expect(tabNews(session("a", "waiting", 2), seen)).toBeNull();
    const tabs = stripTabs([session("a", "idle", 2), session("b", "idle", 2)], ["a", "b"], {
      a: seen,
      b: at(0).toISOString(),
    });
    expect(tabs.map((t) => t.news)).toEqual(["done", null]);
  });

  it("counts a spec to approve as needing you, though the agent is idle", () => {
    const spec = { state: "proposed" } as Session["spec"];
    const sessions = [
      session("a", "idle", 5, { spec }),
      session("b", "waiting", 3),
      session("c", "idle"),
    ];
    const tabs = stripTabs(sessions, ["c"]);
    expect(ids(tabs)).toEqual(["c", "a", "b"]);
    expect(tabs.map((t) => t.need)).toEqual([null, "spec", "answer"]);
    expect(waitingCount(sessions)).toBe(2);
    expect(nextWaiting(sessions, undefined)?.id).toBe("a");
  });

  it("never hides a waiting session behind the cap", () => {
    const waiting = Array.from({ length: MAX_OPEN_SESSIONS + 3 }, (_, i) =>
      session(`w${i}`, "waiting", i),
    );
    expect(stripTabs(waiting, [])).toHaveLength(MAX_OPEN_SESSIONS + 3);
  });

  it("drops archived, missing and non-agent sessions", () => {
    const sessions = [
      session("gone", "idle", 0, { archivedAt: at(1).toISOString() }),
      session("pm", "waiting", 0, { role: "pm" }),
      session("ok", "idle"),
    ];
    expect(ids(stripTabs(sessions, ["gone", "missing", "pm", "ok"]))).toEqual(["ok"]);
    expect(waitingCount(sessions)).toBe(0);
  });
});

describe("next session that needs you", () => {
  const sessions = [
    session("w1", "waiting", 60),
    session("w2", "waiting", 30),
    session("w3", "waiting", 10),
    session("run", "running"),
  ];

  it("starts from the one waiting longest", () => {
    expect(nextWaiting(sessions, undefined)?.id).toBe("w1");
    expect(nextWaiting(sessions, "run")?.id).toBe("w1");
  });

  it("moves on from the one on screen and wraps round", () => {
    expect(nextWaiting(sessions, "w1")?.id).toBe("w2");
    expect(nextWaiting(sessions, "w3")?.id).toBe("w1");
  });

  it("does nothing when nothing waits", () => {
    expect(nextWaiting([session("run", "running")], undefined)).toBeUndefined();
  });
});

describe("closing a tab", () => {
  const tabs = stripTabs(
    [session("a", "idle"), session("b", "idle"), session("c", "idle")],
    ["a", "b", "c"],
  );

  it("goes to the right neighbour, else the left, else nowhere", () => {
    expect(tabAfterClose(tabs, "a")).toBe("b");
    expect(tabAfterClose(tabs, "b")).toBe("c");
    expect(tabAfterClose(tabs, "c")).toBe("b");
    expect(tabAfterClose(tabs.slice(0, 1), "a")).toBeNull();
  });
});

describe("splitPanels", () => {
  const tabs = ["a", "b", "c", "d", "e"];

  it("shows the session on screen beside the newest other tabs, in strip order", () => {
    expect(splitPanels(tabs, "e")).toEqual(["c", "d", "e"]);
    expect(splitPanels(tabs, "a")).toEqual(["a", "d", "e"]);
    expect(splitPanels(tabs, "b", 2)).toEqual(["b", "e"]);
  });

  it("shows nothing when the session isn't a tab or is the only one", () => {
    expect(splitPanels(tabs, "x")).toEqual([]);
    expect(splitPanels(["a"], "a")).toEqual([]);
  });
});
