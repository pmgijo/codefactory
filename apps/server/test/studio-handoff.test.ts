import {
  type FactoryItem,
  type Project,
  type StudioDoc,
  StudioDoc as StudioDocSchema,
} from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import {
  issueBody,
  type StudioFactoryDraft,
  type StudioFactoryPort,
  storyProgress,
} from "../src/services/studio/handoff";
import { epicLegacy } from "../src/services/studio/legacy-handoff";
import type { StudioStore } from "../src/services/studio/store";
import { allStories, mapStories } from "../src/services/studio/stories";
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
                // A proposed story they added from a brainstorm stays on the map until they decide.
                stories: [
                  story("a", "accepted"),
                  { ...story("b", "proposed"), fromBrainstorm: true },
                ],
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
  const raised: StudioFactoryDraft[] = [];
  const jiraRaised: { type: string; summary: string; parentKey?: string | null }[] = [];
  const port: StudioFactoryPort = {
    createItem: (_projectId, draft) => {
      raised.push(draft);
      return { id: `item-${raised.length}` };
    },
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
    now: () => new Date(at),
  });
  return { studio, raised, port, jiraRaised };
}

describe("Product Studio hand-off", () => {
  it("puts each accepted story straight into the factory's queue and locks it", async () => {
    const { studio, raised } = setup();
    const res = await studio.handoffWork.hand("p1", ["a", "b"]);
    expect(res.handed).toEqual([{ storyId: "a", itemId: "item-1", jiraKey: null }]);
    expect(res.failed).toEqual([{ storyId: "b", message: "Accept it first" }]);
    expect(raised[0]).toMatchObject({ workKey: "studio:a", type: "feature", score: 0.9 });
    expect(raised[0]?.summary).toContain("- [ ] It works");
    expect(raised[0]?.summary).toContain("Source: Credit policy 4.2.1");
    expect(raised[0]?.summary).toContain("Epic: Book visits, part 1 of 2");
    // No vision file here, so no quality bar is added.
    expect(raised[0]?.summary).not.toContain("Applies to every story");
    const handed = res.view.doc.domains[0]?.capabilities[0]?.epics[0]?.stories[0];
    expect(handed).toMatchObject({ status: "handed", factoryItemId: "item-1" });
    // The factory is off for this project: hand-off works, with a note.
    expect(res.view.handoff).toMatchObject({ ready: true });
    expect(res.view.handoff.note).toMatch(/factory is off/);
    const again = await studio.handoffWork.hand("p1", ["a"]);
    expect(again.failed[0]?.message).toBe("Already handed to the factory");
  });

  it("gives a factory that reads the backlog one story of an epic at a time", async () => {
    const { studio, raised, port } = setup();
    studio.update("p1", (doc) => mapStories(doc, (s) => ({ ...s, status: "accepted" })));
    const keys = () => raised.map((r) => r.workKey);
    await studio.handoffWork.takeAccepted("p1", 5);
    // The second story builds on the first, so it waits for it.
    await studio.handoffWork.takeAccepted("p1", 5);
    expect(keys()).toEqual(["studio:a"]);
    port.factoryItems = () => [{ id: "item-1", stage: "merged", pr: null } as FactoryItem];
    await studio.handoffWork.takeAccepted("p1", 5);
    expect(keys()).toEqual(["studio:a", "studio:b"]);
  });

  it("keeps hand-off to the local factory, even with a linked Jira project", async () => {
    const { studio, jiraRaised } = setup("github", true);
    expect(studio.view("p1").handoff.jira).toBeNull();
    const res = await studio.handoffWork.hand("p1", ["a"]);
    expect(res.handed[0]?.itemId).toBe("item-1");
    expect(jiraRaised).toEqual([]);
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
            system: "",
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
            suggestedCapabilityId: null,
            homeCheck: null,
            code: [],
            treatment: "carry",
            retireReason: null,
            scope: null,
            epicId: "e1",
            steps: [],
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
      "- [ ] Verify: [BR-VALUATION-001] Over $2.5m needs a visit (changed from: Over $2m needs a visit) (legacy: R.java:3)",
    );
    expect(body).toContain("- [BR-VALUATION-002] Fax the valuer: No fax any more");
    expect(body).toContain("- [ ] Verify: [CT-VALUATION-01] for the same input");
    expect(body).toContain("## Old app's rules to verify");
    expect(body).toMatch(/fits this story and how this app is used/);
    expect(body).toContain("`type` (string), one of: DESKTOP, VISIT");
  });

  it("hands over on a local project too, saying pull requests need GitHub", async () => {
    const { studio, raised } = setup("local");
    expect(studio.view("p1").handoff.ready).toBe(true);
    const res = await studio.handoffWork.hand("p1", ["a"]);
    expect(res.handed).toHaveLength(1);
    expect(raised).toHaveLength(1);
  });

  it("follows the factory item to its pull request and the merge", () => {
    const item = (stage: string, pr: unknown = null) =>
      ({ id: "i1", stage, pr, builderSessionId: "s1" }) as never;
    expect(storyProgress(undefined).stage).toBe("waiting");
    expect(storyProgress(item("backlog")).stage).toBe("waiting");
    expect(storyProgress(item("building")).stage).toBe("building");
    expect(
      storyProgress(item("verifying", { number: 7, url: "https://github.com/o/r/pull/7" })),
    ).toMatchObject({ stage: "pr_open", pr: { number: 7 }, factoryItemId: "i1", sessionId: "s1" });
    expect(storyProgress(item("merged")).stage).toBe("merged");
    expect(storyProgress(item("rejected")).stage).toBe("closed");
  });
});
