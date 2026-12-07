import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CreateProjectResponse, RequirementsDraftInput } from "@codefactory/contracts";
import { strToU8, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type RunningServer, startServer } from "../src";
import { mergeDraft } from "../src/services/requirements/merge";
import { removeTree } from "./support/remove-tree";

/** Requirements briefs over HTTP (§12.9) on a real server, without a runner. */

const TOKEN = "r".repeat(64);
let home: string;
let server: RunningServer;
let projectId: string;
let projectDir: string;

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
  home = mkdtempSync(join(tmpdir(), "codefactory-req-"));
  projectDir = join(home, "loans");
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
  const created = await api("POST", "/projects", {
    source: { type: "local", path: projectDir },
  });
  projectId = CreateProjectResponse.parse(created.body).project.id;
}, 60_000);

afterAll(async () => {
  await server?.close();
  await removeTree(home);
});

describe("requirements routes", () => {
  it("collect sources, decide, approve into the project, and preview the issues", async () => {
    const base = `/projects/${projectId}/requirements`;
    const brief = (await api("POST", base, { title: "Loan top-up" })).body;
    expect(brief.slug).toBe("loan-top-up");
    const at = `${base}/${brief.id}`;

    const pasted = await api("POST", `${at}/sources`, {
      from: "text",
      kind: "chat",
      title: "Teams thread",
      text: "Priya: we need top-ups in the app by June. token ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    });
    expect(pasted.status).toBe(200);
    expect(pasted.body.brief.sources[0]).toMatchObject({ id: "s1", kind: "chat", masked: 1 });

    const xml =
      "<w:document><w:body><w:p><w:r><w:t>Max LVR is 80 percent for top-ups.</w:t></w:r></w:p></w:body></w:document>";
    const docx = Buffer.from(zipSync({ "word/document.xml": strToU8(xml) })).toString("base64");
    const file = await api("POST", `${at}/sources`, {
      from: "file",
      kind: "document",
      title: "Credit policy",
      name: "policy.docx",
      base64: docx,
    });
    expect(file.body.brief.sources[1]).toMatchObject({ id: "s2", kind: "document" });
    expect((await api("GET", `${at}/sources/s2`)).body.text).toContain("Max LVR is 80 percent");

    const internal = await api("POST", `${at}/sources`, {
      from: "link",
      url: "https://127.0.0.1/wiki",
    });
    expect(internal.status).toBe(400);
    expect(internal.body.error.code).toBe("brief_link_internal");

    // The analyst's draft, as its tool would save it (no runner here).
    const stored = server.services.briefs.get(projectId, brief.id);
    const draft = mergeDraft(
      null,
      RequirementsDraftInput.parse({
        summary: "Top-ups in the app.",
        problem: "Top-ups need a branch visit.",
        requirements: [
          {
            id: "R-1",
            kind: "functional",
            title: "Request a top-up",
            statement: "As a borrower, I want to request a top-up in the app.",
            priority: "must",
            acceptance: ["Given an eligible loan, when I request $10k, then it is lodged"],
            basis: "stated",
            sources: [{ sourceId: "s1", quote: "we need top-ups in the app" }],
          },
          {
            id: "R-2",
            kind: "functional",
            title: "Top-up by phone",
            statement: "As a borrower, I want to top up by phone.",
            priority: "could",
            acceptance: [],
            basis: "inferred",
          },
        ],
        questions: [{ id: "Q-1", text: "What is the max LVR?", requirementIds: ["R-1"] }],
      }),
      new Date(),
    );
    server.services.briefs.save({ ...stored, draft });

    await api("PUT", `${at}/requirements/R-1`, { status: "accepted" });
    await api("PUT", `${at}/requirements/R-2`, { status: "out_of_scope" });
    const blocked = await api("POST", `${at}/approve`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe("brief_blocked");

    await api("PUT", `${at}/questions/Q-1`, { answer: "80%" });
    const approved = await api("POST", `${at}/approve`);
    expect(approved.status).toBe(200);
    const docPath = join(projectDir, ".codefactory/requirements/loan-top-up.md");
    expect(existsSync(docPath)).toBe(true);
    expect(readFileSync(docPath, "utf8")).toContain("### R-1. Request a top-up");

    // The analyst's breakdown, as its tool would save it; the person edits, then previews.
    const latest = server.services.briefs.get(projectId, brief.id);
    server.services.briefs.save({
      ...latest,
      workItems: [
        {
          id: "W-1",
          kind: "story",
          title: "Top-up form",
          description: "Add the form",
          requirementIds: ["R-1"],
          acceptance: ["Given an eligible loan, when I submit, then it is lodged"],
          size: "M",
          dependsOn: [],
          issues: [],
        },
      ],
    });
    await api("PUT", `${at}/items/W-1`, { title: "Top-up request form" });
    const preview = await api("POST", `${at}/issues/preview`, { target: "jira", itemIds: ["W-1"] });
    expect(preview.body[0]).toMatchObject({ type: "Story", title: "Top-up request form" });
    expect(preview.body[0].body).toContain("**R-1** Request a top-up");
    expect(preview.body[0].body).toContain("- [ ] Given an eligible loan");

    // A local project has neither GitHub nor Jira: nothing is sent.
    const refused = await api("POST", `${at}/issues`, { target: "jira", itemIds: ["W-1"] });
    expect(refused.body.error.code).toBe("jira_not_linked");

    const list = (await api("GET", base)).body;
    expect(list[0]).toMatchObject({ requirements: 2, accepted: 1, openQuestions: 0, workItems: 1 });
  });
});
