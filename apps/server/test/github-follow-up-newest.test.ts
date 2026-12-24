import type { GithubPr, Session } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { PrFollowUp } from "../src/services/github/follow-up";
import { sampleSession } from "./helpers";

const pr = (number: number, state: GithubPr["state"] = "open") =>
  ({
    projectId: "p1",
    number,
    url: `https://github.com/o/r/pull/${number}`,
    state,
    title: `PR ${number}`,
    sessionId: "s1",
    linkedIssues: [],
  }) as unknown as GithubPr;

function env(current: number) {
  let session: Session = {
    ...sampleSession,
    id: "s1",
    status: "idle",
    pr: { number: current, url: `https://github.com/o/r/pull/${current}`, state: "open" },
  };
  const stopped: string[] = [];
  const follow = new PrFollowUp({
    client: {} as never,
    inbox: { dismissRequestsForSession: () => undefined } as never,
    repoOf: () => null,
    runner: {
      request: async (cmd: { name: string }) => {
        stopped.push(cmd.name);
        return {};
      },
    } as never,
    repo: {
      find: () => ({ session }),
      update: (_id: string, fn: (s: Session) => Session) => {
        session = fn(session);
        return session;
      },
    } as never,
  });
  return { follow, session: () => session, stopped };
}

describe("a session that opened more than one pull request", () => {
  it("keeps its newest PR when an earlier one changes or merges", async () => {
    const e = env(12);
    await e.follow.handle("pr.updated", pr(9));
    expect(e.session().pr?.number).toBe(12);
    await e.follow.handle("pr.merged", pr(9, "merged"));
    expect(e.session().pr?.number).toBe(12);
    expect(e.session().status).toBe("idle");
    expect(e.stopped).toEqual([]);
  });

  it("moves to a newer PR", async () => {
    const e = env(9);
    await e.follow.handle("pr.opened", pr(12));
    expect(e.session().pr?.number).toBe(12);
  });
});
