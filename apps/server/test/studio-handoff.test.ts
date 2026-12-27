import { type Project, type StudioDoc, StudioDoc as StudioDocSchema } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { issueBody, type StudioFactoryPort, storyProgress } from "../src/services/studio/handoff";
import { epicLegacy } from "../src/services/studio/legacy-handoff";
import type { StudioStore } from "../src/services/studio/store";
import { allStories } from "../src/services/studio/stories";
import { StudioService } from "../src/services/studio/studio-service";

const at = "2026-12-27T10:00:00.000Z";

const story = (id: string, status: "proposed" | "accepted") => ({
  id,
  title: `Story ${id}`,
  summary: "Why it matters",
  acceptanceCriteria: ["It works"],
  status,
  issue: null,
  handedAt: null,
});

function setup(kind: "github" | "local" = "github", jiraOn = false) {
  let saved: StudioDoc = StudioDocSchema.parse({
    projectId: "p1",
    createdAt: at,
    updatedAt: at,
    domains: [
      {
        id: "d1",
        name: "Valuation",
        capabilities: [
          {
            id: "c1",
            name: "Site visit",
            state: "missing",
            gap: { impact: "high", line: "Big loans wait" },
            epics: [
              {
                id: "e1",
                title: "Book visits",
                source: { kind: "source", label: "Credit policy 4.2.1" },
                stories: [story("a", "accepted"), story("b", "proposed")],
              },
            ],
          },
        ],
      },
    ],
  });
  const store = {
    find: () => saved,
    save: (doc: StudioDoc) => {
      saved = doc;
      return doc;
    },
    recordBytes: () => 0,
    workBytes: () => 0,
  } as unknown as StudioStore;
  const raised: { title: string; body: string; labels: string[] }[] = [];
  const jiraRaised: { type: string; summary: string; parentKey?: string | null }[] = [];
  const port: StudioFactoryPort = {
    createIssue: async (_projectId, req) => {
      raised.push(req);
      return {
        number: 41 + raised.length,
        url: `https://github.com/o/r/issues/${41 + raised.length}`,
      };
    },
    issues: () => [],
    prs: () => [],
    factoryItems: () => [],
    jira: {
      linked: () => (jiraOn ? "PAY on bank.atlassian.net" : null),
      createIssue: async (_projectId, issue) => {
        jiraRaised.push(issue);
        const key = `PAY-${jiraRaised.length}`;
        return { key, url: `https://bank.atlassian.net/browse/${key}` };
      },
    },
  };
  const project = {
    id: "p1",
    kind,
    path: "/tmp/codefactory-studio-handoff-none",
    visionPath: ".codefactory/VISION.md",
    autonomyMode: "assisted",
  } as unknown as Project;
  const studio = new StudioService({
    store,
    project: () => project,
    complete: async () => null,
    factory: port,
    enabled: () => true,
    now: () => new Date(at),
  });
  return { studio, raised, port, jiraRaised };
}

describe("Product Studio hand-off", () => {
  it("raises a labelled issue per accepted story and locks it", async () => {
    const { studio, raised } = setup();
    const res = await studio.handoffWork.hand("p1", ["a", "b"]);
    expect(res.handed).toEqual([
      { storyId: "a", number: 42, url: "https://github.com/o/r/issues/42", jiraKey: null },
    ]);
    expect(res.failed).toEqual([{ storyId: "b", message: "Accept it first" }]);
    expect(raised[0]?.labels).toEqual(["codefactory-factory", "factory:feature"]);
    expect(raised[0]?.body).toContain("- [ ] It works");
    expect(raised[0]?.body).toContain("Source: Credit policy 4.2.1");
    // No vision file here, so no quality bar is added.
    expect(raised[0]?.body).not.toContain("Applies to every story");
    const handed = res.view.doc.domains[0]?.capabilities[0]?.epics[0]?.stories[0];
    expect(handed).toMatchObject({ status: "handed", issue: { number: 42 } });
    // The factory is off for this project: hand-off works, with a note.
    expect(res.view.handoff).toMatchObject({ ready: true });
    expect(res.view.handoff.note).toMatch(/factory is off/);
    const again = await studio.handoffWork.hand("p1", ["a"]);
    expect(again.failed[0]?.message).toBe("Already handed to the factory");
  });

  it("raises the story in the linked Jira project too, under an epic", async () => {
    const { studio, jiraRaised } = setup("github", true);
    expect(studio.view("p1").handoff.jira).toBe("PAY on bank.atlassian.net");
    const res = await studio.handoffWork.hand("p1", ["a"]);
    expect(res.handed[0]?.jiraKey).toBe("PAY-2");
    expect(jiraRaised.map((i) => [i.type, i.parentKey ?? null])).toEqual([
      ["Epic", null],
      ["Story", "PAY-1"],
    ]);
    const epic = res.view.doc.domains[0]?.capabilities[0]?.epics[0];
    expect(epic?.jira?.key).toBe("PAY-1");
    expect(epic?.stories[0]?.jira?.key).toBe("PAY-2");
  });

  it("adds the vision's quality bar to every story's acceptance criteria", () => {
    const { studio } = setup();
    const row = allStories(studio.doc("p1"))[0];
    if (!row) throw new Error("no story");
    const body = issueBody(row, ["Every change has tests", "WCAG AA"]);
    expect(body).toMatch(
      /Applies to every story[^\n]*\n- \[ \] Every change has tests\n- \[ \] WCAG AA/,
    );
  });

  it("carries a legacy feature's rules (with their ids) and contract tests onto the story", () => {
    const { studio } = setup();
    const row = allStories(studio.doc("p1"))[0];
    if (!row) throw new Error("no story");
    const legacy = epicLegacy("e1", [
      {
        module: "apps/valuation",
        code: "VALUATION",
        scannedAt: "2026-12-27T10:00:00.000Z",
        contracts: [
          {
            id: "CT-VALUATION-01",
            name: "Order valuation",
            target: "Valuer API",
            code: null,
            fields: [{ name: "type", type: "string", values: ["DESKTOP", "VISIT"], mapsFrom: "" }],
          },
        ],
        features: [
          {
            id: "LF-VALUATION-01",
            name: "Site visit check",
            summary: "",
            capabilityId: "c1",
            capabilityName: "",
            code: [],
            treatment: "carry",
            epicId: "e1",
            contractIds: ["CT-VALUATION-01"],
            rules: [
              {
                id: "BR-VALUATION-001",
                statement: "Over $2m needs a visit",
                code: { path: "R.java", line: 3 },
                status: "changed",
                newStatement: "Over $2.5m needs a visit",
                reason: null,
              },
              {
                id: "BR-VALUATION-002",
                statement: "Fax the valuer",
                code: null,
                status: "retired",
                newStatement: null,
                reason: "No fax any more",
              },
            ],
          },
        ],
      },
    ]);
    const body = issueBody(row, [], legacy);
    expect(body).toContain(
      "- [ ] [BR-VALUATION-001] Over $2.5m needs a visit (changed from: Over $2m needs a visit) (legacy: R.java:3)",
    );
    expect(body).toContain("- [BR-VALUATION-002] Fax the valuer: No fax any more");
    expect(body).toContain("[CT-VALUATION-01] Contract test");
    expect(body).toContain("`type` (string), one of: DESKTOP, VISIT");
  });

  it("isn't available on a local project", async () => {
    const { studio } = setup("local");
    expect(studio.view("p1").handoff.ready).toBe(false);
    await expect(studio.handoffWork.hand("p1", ["a"])).rejects.toThrow(/no GitHub remote/);
  });

  it("follows the issue to its pull request and the merge", () => {
    const issue = { number: 42, state: "open" } as never;
    const pr = (state: string) =>
      ({ number: 7, url: "https://github.com/o/r/pull/7", state, linkedIssues: [42] }) as never;
    const item = {
      id: "i1",
      issue: { number: 42 },
      builderSessionId: "s1",
      stage: "building",
    } as never;
    expect(storyProgress(42, { issues: [issue], prs: [], items: [] }).stage).toBe("waiting");
    expect(storyProgress(42, { issues: [issue], prs: [pr("open")], items: [item] })).toMatchObject({
      stage: "pr_open",
      pr: { number: 7 },
      factoryItemId: "i1",
      sessionId: "s1",
    });
    expect(storyProgress(42, { issues: [issue], prs: [pr("merged")], items: [] }).stage).toBe(
      "merged",
    );
    const closed = { number: 42, state: "closed" } as never;
    expect(storyProgress(42, { issues: [closed], prs: [pr("closed")], items: [] }).stage).toBe(
      "closed",
    );
  });
});
