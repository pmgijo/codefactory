import { StudioChange } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import type { StudioService } from "../src/services/studio/studio-service";
import { gateValue } from "../src/services/studio/value-gate";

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
