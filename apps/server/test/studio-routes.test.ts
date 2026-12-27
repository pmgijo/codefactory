import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CreateProjectResponse, PRODUCT_STUDIO_ENV } from "@codefactory/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type RunningServer, startServer } from "../src";
import { removeTree } from "./support/remove-tree";

/** Product Studio over HTTP on a real server, without a runner. */

const TOKEN = "s".repeat(64);
let home: string;
let server: RunningServer;
let projectId: string;
const before = process.env[PRODUCT_STUDIO_ENV];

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
});
