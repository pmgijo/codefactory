import { defaultSettings, type Settings } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FACTORY_STARTER } from "../src/services/factory/starter";
import { ArchiveOnMerge, archiveOnMergeDue } from "../src/services/sessions/archive-on-merge";
import { sampleSession } from "./helpers";
import { createGithubEnv, type GithubEnv } from "./support/github-env";

let env: GithubEnv;
let service: ArchiveOnMerge;
let settings: Settings;
let archived: string[];
const P = "p-gh";

beforeEach(() => {
  env = createGithubEnv();
  settings = defaultSettings();
  archived = [];
  service = new ArchiveOnMerge({
    store: env.store,
    repo: env.repo,
    settings: () => settings,
    // Stands in for `WorktreeCleanup.archive`: hide the session.
    archive: async (id) => {
      archived.push(id);
      env.repo.update(id, (s) => ({ ...s, archivedAt: "2026-11-07T11:00:00.000Z" }));
    },
    initialDelayMs: 1e9,
  });
  service.start();
});

afterEach(async () => {
  service.stop();
  await env.close();
});

/** Let the store's subscribers run (they hand off with `setImmediate`), then the service. */
const settle = async () => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  await service.idle();
};

const sync = async () => {
  await env.service.syncNow(P);
  await settle();
};

async function sessionWithPr(patch: Parameters<GithubEnv["addSession"]>[0] = {}) {
  const session = env.addSession({ branch: "codefactory/task-1", ...patch });
  env.gh.addPr("codefactory/task-1");
  await sync();
  return session;
}

const merge = async () => {
  env.gh.touch(1, (i) => {
    if (!i.pr) return;
    i.pr.merged = true;
    i.pr.mergedAt = "2026-11-07T10:30:00Z";
    i.state = "closed";
    i.closedAt = i.pr.mergedAt;
  });
  await sync();
};

describe("archive on merge", () => {
  it("archives a session the user started once its pull request merges", async () => {
    const s = await sessionWithPr();
    expect(archived).toEqual([]);
    await merge();
    expect(archived).toEqual([s.id]);
    expect(env.repo.find(s.id)?.startMeta?.archivedOnMerge).toEqual([1]);
  });

  it("waits for a session in a turn, then archives it", async () => {
    const s = await sessionWithPr({ status: "running" });
    await merge();
    expect(archived).toEqual([]);
    // The turn ends; the merge follow-up (not started here) has linked the merged PR.
    env.repo.update(s.id, (x) => ({
      ...x,
      status: "idle",
      pr: { number: 1, url: "https://github.com/o/r/pull/1", state: "merged" },
    }));
    expect(await service.catchUp()).toEqual([s.id]);
  });

  it("doesn't archive again a session the user unarchived", async () => {
    const s = await sessionWithPr();
    await merge();
    env.repo.update(s.id, (x) => ({ ...x, archivedAt: null }));
    expect(await service.catchUp()).toEqual([]);
    expect(env.repo.get(s.id).archivedAt).toBeNull();
  });

  it("archives merged and closed PRs, leaves factory sessions and open ones, stops when off", async () => {
    const pr = { number: 1, url: "https://github.com/o/r/pull/1" } as const;
    const base = { ...sampleSession, status: "completed" as const };
    expect(archiveOnMergeDue({ ...base, pr: { ...pr, state: "merged" } }, null)).toBe(true);
    expect(archiveOnMergeDue({ ...base, pr: { ...pr, state: "closed" } }, null)).toBe(true);
    expect(archiveOnMergeDue({ ...base, pr: { ...pr, state: "open" } }, null)).toBe(false);
    expect(
      archiveOnMergeDue(
        { ...base, startedBy: FACTORY_STARTER, pr: { ...pr, state: "merged" } },
        null,
      ),
    ).toBe(false);
    // A merge event counts before the session's link shows it, unless it moved to another PR.
    expect(archiveOnMergeDue({ ...base, pr: { ...pr, state: "open" } }, null, 1)).toBe(true);
    expect(archiveOnMergeDue({ ...base, pr: { ...pr, number: 2, state: "open" } }, null, 1)).toBe(
      false,
    );

    settings = { ...settings, sessions: { ...settings.sessions, archiveOnMerge: false } };
    await sessionWithPr();
    await merge();
    expect(archived).toEqual([]);
    expect(await service.catchUp()).toEqual([]);
  });
});
