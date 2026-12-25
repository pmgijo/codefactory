import {
  type AgentEventOf,
  agentEventToNewEvent,
  defaultSettings,
  type GithubPr,
  type Item,
  type Settings,
  type UserInput,
} from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MergeOverlap,
  overlapNotice,
  overlappingFiles,
} from "../src/services/sessions/merge-overlap";
import { createGithubEnv, type GithubEnv } from "./support/github-env";

let env: GithubEnv;
let service: MergeOverlap;
let settings: Settings;
let steered: Array<{ id: string; input: UserInput }>;
let merged: string[];
let refuse: Set<string>;
const P = "p-gh";

beforeEach(() => {
  env = createGithubEnv();
  settings = defaultSettings();
  steered = [];
  merged = ["src/app.ts", "docs/guide.md"];
  refuse = new Set();
  service = new MergeOverlap({
    store: env.store,
    repo: env.repo,
    settings: () => settings,
    prPaths: async (_pr: GithubPr) => merged,
    steer: async (id, input) => {
      if (refuse.has(id)) throw new Error("No turn is running");
      steered.push({ id, input });
    },
  });
  service.start();
});

afterEach(async () => {
  service.stop();
  await env.close();
});

const settle = async () => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  await service.idle();
};

const sync = async () => {
  await env.service.syncNow(P);
  await settle();
};

/** A file edit the agent made, recorded as the runner's ingestion does. */
function edited(sessionId: string, path: string): void {
  const item: Item = {
    id: `e-${sessionId}-${path}`,
    kind: "tool_call",
    toolKind: "file_edit",
    status: "completed",
    toolName: "Edit",
    changes: [{ path, change: "modify" }],
  };
  const event: AgentEventOf<"item.completed"> = {
    type: "item.completed",
    threadId: "t1",
    turnId: "u1",
    item,
  };
  env.store.append([agentEventToNewEvent(sessionId, event)]);
}

/** The owner's PR (session s1's branch), opened then merged on GitHub. */
async function mergeOwnersPr() {
  env.gh.touch(1, (i) => {
    if (!i.pr) return;
    i.pr.merged = true;
    i.pr.mergedAt = "2026-11-07T10:30:00Z";
    i.state = "closed";
    i.closedAt = i.pr.mergedAt;
  });
  await sync();
}

describe("overlap warnings on merge", () => {
  it("tells a working session that edited a merged file, once, and nobody else", async () => {
    const owner = env.addSession({ branch: "codefactory/task-1" });
    env.gh.addPr("codefactory/task-1");
    await sync();
    const busy = env.addSession({ status: "running" });
    const elsewhere = env.addSession({ status: "running" });
    const idle = env.addSession({ status: "idle" });
    // An absolute path inside the worktree matches the PR's repository-relative one.
    edited(busy.id, `${busy.worktreePath}/src/app.ts`);
    edited(owner.id, "src/app.ts");
    edited(elsewhere.id, "src/other.ts");
    edited(idle.id, "src/app.ts");

    await mergeOwnersPr();

    expect(steered.map((s) => s.id)).toEqual([busy.id]);
    expect(steered[0]?.input.from).toBe("codefactory");
    expect(steered[0]?.input.text).toContain("PR #1");
    expect(steered[0]?.input.text).toContain("`src/app.ts`");
    expect(steered[0]?.input.text).not.toContain("guide.md");

    // The same merge seen again tells nobody twice.
    await sync();
    expect(steered).toHaveLength(1);
  });

  it("does nothing when switched off", async () => {
    settings = { ...settings, sessions: { ...settings.sessions, mergeOverlap: false } };
    env.addSession({ branch: "codefactory/task-1" });
    env.gh.addPr("codefactory/task-1");
    await sync();
    const busy = env.addSession({ status: "running" });
    edited(busy.id, "src/app.ts");
    await mergeOwnersPr();
    expect(steered).toEqual([]);
  });

  it("survives a turn that ended before it was told", async () => {
    env.addSession({ branch: "codefactory/task-1" });
    env.gh.addPr("codefactory/task-1");
    await sync();
    const gone = env.addSession({ status: "running" });
    const busy = env.addSession({ status: "running" });
    edited(gone.id, "src/app.ts");
    edited(busy.id, "src/app.ts");
    refuse.add(gone.id);
    await mergeOwnersPr();
    expect(steered.map((s) => s.id)).toEqual([busy.id]);
  });
});

describe("overlappingFiles", () => {
  it("matches worktree-relative, absolute and Windows paths, and old names of renames", () => {
    const session = { worktreePath: "C:\\dev\\wt\\s1" };
    expect(
      overlappingFiles(
        session,
        ["C:\\dev\\wt\\s1\\apps\\web\\App.tsx", "./README.md", "lib/old-name.ts"],
        ["apps/web/App.tsx", "README.md", "lib/old-name.ts", "lib/untouched.ts"],
      ),
    ).toEqual(["apps/web/App.tsx", "README.md", "lib/old-name.ts"]);
    expect(overlappingFiles({ worktreePath: null }, [], ["a.ts"])).toEqual([]);
  });

  it("names at most five files in the notice", () => {
    const files = ["a", "b", "c", "d", "e", "f", "g"].map((f) => `${f}.ts`);
    const text = overlapNotice({ number: 7, title: "Tidy", baseBranch: "main" }, files);
    expect(text).toContain("`e.ts` and 2 more");
    expect(text).not.toContain("f.ts");
  });
});
