import { StudioCapability, StudioChange, StudioDomain } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import type { StudioService } from "../src/services/studio/studio-service";
import { gateValue, goalGapsOf } from "../src/services/studio/value-gate";

const change = (id: string, title: string, op = "add-epic") =>
  StudioChange.parse({ id, runId: "r", op, domain: "Giving", capabilityId: id, title });

/** A studio whose agent scores everything 4 and names these repeats. */
const studio = (repeats: { id: string; by: string }[]) =>
  ({
    complete: async (_project: string, job: string, _system: string, prompt: string) =>
      JSON.stringify({
        items:
          job === "studio.covered"
            ? repeats
            : [...prompt.matchAll(/^\[([^\]]+)\]/gm)].map((m) => ({
                id: m[1],
                value: "People can give.",
                score: 4,
              })),
      }),
  }) as unknown as StudioService;

const gate = (repeats: { id: string; by: string }[], changes: StudioChange[]) =>
  gateValue(studio(repeats), "p", changes, [], () => {});

describe("work proposed twice in different words", () => {
  const list = [
    change("a", "Take donations and renewals online"),
    change("b", "Let visitors give online"),
    change("c", "Send amounts in cents", "add-bug"),
  ];

  it("is said once, and listed on the run with the work that does it", async () => {
    const got = await gate([{ id: "W2", by: "W1" }], list);
    expect(got.changes.map((c) => c.id)).toEqual(["a", "c"]);
    expect(got.leftOut).toEqual([
      {
        title: "Let visitors give online",
        why: 'Already part of "Take donations and renewals online"',
      },
    ]);
  });

  it("never loses both of two that name each other, or work named by an id that isn't there", async () => {
    const both = [
      { id: "W1", by: "W2" },
      { id: "W2", by: "W1" },
    ];
    expect((await gate(both, list)).changes).toHaveLength(2);
    expect((await gate([{ id: "W1", by: "W9" }], list)).changes).toHaveLength(3);
  });
});

describe("a gap that holds back a goal of the vision", () => {
  const cap = (id: string, line: string, goalId: string | null, state = "partial") =>
    StudioCapability.parse({ id, name: id, state, gap: { impact: "medium", line, goalId } });
  const domain = StudioDomain.parse({
    id: "d",
    name: "Admin",
    capabilities: [
      cap("emails", "Nothing emails people before a loan is due", "g1", "missing"),
      cap("totals", "The panel opens, but its home page shows no totals", "g2"),
      cap("polish", "The list is plain", null),
    ],
  });
  const goals = [
    { id: "g1", title: "An email the day before a loan is due" },
    { id: "g2", title: "The admin home shows totals" },
  ];
  const run = (
    answers: Record<string, object>,
    changes: StudioChange[],
    unsure: string[] = [],
    repeats: object[] = [],
  ) => {
    const prompts: string[] = [];
    const agent = {
      complete: async (_p: string, job: string, _s: string, prompt: string) => {
        prompts.push(prompt);
        const items = Object.entries(answers).map(([id, a]) => ({ id, ...a }));
        return JSON.stringify({ items: job === "studio.covered" ? repeats : items });
      },
    } as unknown as StudioService;
    const find = goalGapsOf([domain], new Set(unsure), goals);
    return gateValue(agent, "p", changes, [], () => {}, undefined, find).then((got) => ({
      ...got,
      prompts,
    }));
  };
  const work = (id: string, capabilityId: string, title: string) => ({
    ...change(id, title),
    capabilityId,
  });
  const low = { value: "Nice to have.", score: 2 };

  it("keeps its best piece of work however low it scores, and only that one", async () => {
    const got = await run({ a: low, b: { value: "Less.", score: 1 }, c: low }, [
      work("b", "emails", "Tidy the email footer"),
      work("a", "emails", "Email people before a loan is due"),
      work("c", "polish", "Add stripes to the list"),
    ]);
    expect(got.changes.map((c) => c.id)).toEqual(["a"]);
    expect(got.leftOut.map((l) => l.title)).toEqual([
      "Tidy the email footer",
      "Add stripes to the list",
    ]);
    expect(got.prompts.join()).toContain("An email the day before a loan is due");
  });

  it("becomes work as the code check found it when its work reads as already built", async () => {
    const got = await run({ a: { value: "They get in.", score: 4, built: true } }, [
      work("a", "totals", "Open the admin panel"),
    ]);
    expect(got.changes).toHaveLength(1);
    expect(got.changes[0]).toMatchObject({ op: "add-epic", capabilityId: "totals" });
    expect(got.changes[0]?.epic?.title).toBe("Its home page shows no totals");
    expect(got.changes[0]?.epic?.stories[0]?.acceptanceCriteria).toEqual([goals[1]?.title]);
  });

  it("isn't kept when the check was unsure, or when other work does it in full", async () => {
    const list = [work("a", "emails", "Email people before a loan is due")];
    expect((await run({ a: low }, list, ["emails"])).changes).toEqual([]);
    const other = work("b", "polish", "Send every loan email");
    const both = await run(
      { a: low, b: { value: "All emails.", score: 5 } },
      [...list, other],
      [],
      [{ id: "W1", by: "W2" }],
    );
    expect(both.changes.map((c) => c.id)).toEqual(["b"]);
  });
});
