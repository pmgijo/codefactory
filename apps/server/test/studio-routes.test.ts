import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CreateProjectResponse, PRODUCT_STUDIO_ENV } from "@codefactory/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type RunningServer, startServer } from "../src";
import { NoopUtilityService } from "../src/services/utility";
import { removeTree } from "./support/remove-tree";

/** Product Studio over HTTP on a real server, without a runner. */

const TOKEN = "s".repeat(64);
let home: string;
let server: RunningServer;
let projectId: string;
const before = process.env[PRODUCT_STUDIO_ENV];

/** Scripted utility model: answers each Product Studio job from `answers`, by job name. */
const answers = new Map<string, string | null>();
class ScriptedUtility extends NoopUtilityService {
  override async complete(...args: unknown[]): Promise<string | null> {
    return answers.get(String(args[0])) ?? null;
  }
}

const waitFor = async <T>(read: () => Promise<T>, done: (v: T) => boolean): Promise<T> => {
  const until = Date.now() + 10_000;
  for (;;) {
    const v = await read();
    if (done(v) || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
};

const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${server.url}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // biome-ignore lint/suspicious/noExplicitAny: test reads loosely
  return { status: res.status, body: (await res.json()) as any };
};

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "codefactory-studio-"));
  const projectDir = join(home, "loans");
  mkdirSync(projectDir);
  server = await startServer({
    port: 0,
    dataDir: join(home, "data"),
    token: TOKEN,
    runner: false,
    secrets: "memory",
    checkSetupOnStart: false,
    userHome: home,
    utility: new ScriptedUtility(),
  });
  const created = await api("POST", "/projects", { source: { type: "local", path: projectDir } });
  projectId = CreateProjectResponse.parse(created.body).project.id;
}, 60_000);

afterAll(async () => {
  if (before === undefined) delete process.env[PRODUCT_STUDIO_ENV];
  else process.env[PRODUCT_STUDIO_ENV] = before;
  await server?.close();
  await removeTree(home);
});

describe("Product Studio routes", () => {
  it("are hidden while the switch is off", async () => {
    delete process.env[PRODUCT_STUDIO_ENV];
    const res = await api("GET", `/projects/${projectId}/studio`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("studio_off");
    expect((await api("GET", "/snapshot")).body.features).toEqual({ productStudio: false });
  });

  it("answer an empty record once switched on", async () => {
    process.env[PRODUCT_STUDIO_ENV] = "1";
    expect((await api("GET", "/snapshot")).body.features).toEqual({ productStudio: true });
    const res = await api("GET", `/projects/${projectId}/studio`);
    expect(res.status).toBe(200);
    expect(res.body.doc).toMatchObject({ projectId, sources: [], domains: [] });
    // A local project can't hand stories to the factory: it raises GitHub issues.
    expect(res.body.handoff.ready).toBe(false);
  });

  it("drafts a vision from a paragraph, takes edits and approves versions", async () => {
    process.env[PRODUCT_STUDIO_ENV] = "1";
    const base = `/projects/${projectId}/studio`;
    answers.set(
      "studio.vision",
      'Here it is:\n```json\n{"statement": "Home loans decided in a day.", "goals": [{"title": "Same-day decisions", "outcome": "80% decided within 24 hours", "fromSentence": "Most loans should be decided the same day."}, {"title": "Fewer manual valuations"}]}\n```',
    );
    const paragraph =
      "We help brokers get home loans approved. Most loans should be decided the same day.";
    const started = await api("POST", `${base}/vision/draft`, { paragraph });
    expect(started.status).toBe(200);
    const ready = await waitFor(
      () => api("GET", base),
      (r) => r.body.doc.vision.draft?.status !== "drafting",
    );
    const draft = ready.body.doc.vision.draft;
    expect(draft).toMatchObject({ status: "ready", statement: "Home loans decided in a day." });
    expect(draft.goals.map((g: { id: string }) => g.id)).toEqual(["g1", "g2"]);

    const saved = await api("PUT", `${base}/vision/draft`, {
      statement: draft.statement,
      goals: [draft.goals[0]],
    });
    expect(saved.body.doc.vision.draft.goals).toHaveLength(1);
    const approved = await api("POST", `${base}/vision/approve`);
    expect(approved.body.doc.vision.draft).toBeNull();
    expect(approved.body.doc.vision.versions).toMatchObject([{ version: 1, paragraph }]);

    const edited = await api("POST", `${base}/vision/edit`);
    expect(edited.body.doc.vision.draft).toMatchObject({ status: "ready", paragraph });
    await api("PUT", `${base}/vision/draft`, {
      statement: "Home loans decided in an hour.",
      goals: [draft.goals[0]],
    });
    const second = await api("POST", `${base}/vision/approve`);
    expect(second.body.doc.vision.versions.map((v: { version: number }) => v.version)).toEqual([
      1, 2,
    ]);

    // No model answering: the draft fails with a reason and can be written by hand.
    answers.delete("studio.vision");
    await api("POST", `${base}/vision/draft`, { paragraph });
    const failed = await waitFor(
      () => api("GET", base),
      (r) => r.body.doc.vision.draft?.status !== "drafting",
    );
    expect(failed.body.doc.vision.draft).toMatchObject({ status: "failed" });
    expect(failed.body.doc.vision.draft.error).toMatch(/No agent answered/);
    const discarded = await api("DELETE", `${base}/vision/draft`);
    expect(discarded.body.doc.vision.draft).toBeNull();
  });
});
