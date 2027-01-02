import { StudioDoc, type StudioScan, type StudioView } from "@codefactory/contracts";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SynthSteps } from "@/components/studio/synth-steps";
import { stepProgress } from "@/components/studio/work-progress";

/** A long step says what it is doing and when it last heard from an agent. */

const START = Date.parse("2026-12-29T10:00:00.000Z");
const at = (secs: number) => new Date(START + secs * 1_000).toISOString();
const turn = (id: string, over: object) => ({
  id,
  step: "propose",
  round: 1,
  who: "lead",
  about: "The map",
  capabilityId: null,
  status: "done",
  at: at(0),
  ...over,
});
const mapAgreed = turn("t1", { step: "agree" });

function show(run: object, updated: number) {
  const doc = StudioDoc.parse({
    projectId: "p",
    createdAt: at(0),
    updatedAt: at(updated),
    scans: [{ id: "r", status: "running", startedAt: at(0), stepAt: at(60), ...run }],
  });
  render(<SynthSteps view={{ doc } as StudioView} run={doc.scans[0] as StudioScan} />);
  return within(screen.getByTestId("studio-flow")).getAllByRole("listitem");
}

beforeEach(() => vi.useFakeTimers({ now: START + 130_000 }));
afterEach(() => vi.useRealTimers());

describe("a step's count", () => {
  it("is read from its line, and never made up", () => {
    expect(stepProgress("Listing the code: 1,200 of 5,000 files")).toEqual({
      done: 1_200,
      total: 5_000,
    });
    expect(stepProgress("The panel is working out what is missing")).toBeNull();
  });
});

describe("a running gap analysis", () => {
  const checking = {
    step: "Checking each gap against the code: 22 of 68 done",
    debate: [
      mapAgreed,
      turn("t2", {
        step: "check",
        who: "codebase",
        about: "Search the pastor register",
        capabilityId: "c1",
        status: "running",
        at: at(100),
      }),
    ],
  };

  it("counts the gaps checked in the code under naming them, not planning", () => {
    show(checking, 118);
    const activity = screen.getByTestId("studio-run-activity");
    expect(activity.closest("li")?.textContent).toContain("Names the gaps22 of 68");
    expect(activity.textContent).toContain("Search the pastor registerreading its code0:30");
  });

  it("says when it has been quiet for longer than an agent may take", () => {
    vi.setSystemTime(START + 118_000 + 15 * 60_000);
    show({ step: "Checking that each change adds something", debate: [mapAgreed] }, 118);
    expect(screen.getByTestId("studio-run-activity").textContent).toContain(
      "Nothing new for 15:00",
    );
  });

  it("says what it does when no turn is going on", () => {
    const step = "Checking that each change adds something to the product";
    show({ step, debate: [mapAgreed] }, 129);
    const activity = screen.getByTestId("studio-run-activity");
    expect(activity.closest("li")?.textContent).toContain("Keeps what is worth doing");
    expect(activity.textContent).toContain(step);
    expect(activity.textContent).toContain("last update just now");
  });
});
