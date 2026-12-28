import type { Session } from "@codefactory/contracts";
import { expect, it } from "vitest";
import { openSessions } from "@/lib/session-filter";

const session = (id: string, status: string, minute: number, over = {}) =>
  ({
    id,
    status,
    projectId: "p",
    role: "agent",
    archivedAt: null,
    updatedAt: `2026-12-29T10:${minute}:00.000Z`,
    ...over,
  }) as unknown as Session;

it("lists what is going on now, what waits for you first, and the session on screen", () => {
  const all = [
    session("done", "completed", 50),
    session("working", "running", 40),
    session("queued", "queued", 30),
    session("asks", "waiting", 20),
    session("elsewhere", "running", 45, { projectId: "q" }),
    session("archived", "running", 45, { archivedAt: "2026-12-29T10:46:00.000Z" }),
  ];
  const ids = (onScreen?: string) => openSessions(all, "p", onScreen).map((s) => s.id);
  expect(ids()).toEqual(["asks", "working", "queued"]);
  expect(ids("done")).toEqual(["asks", "done", "working", "queued"]);
});
