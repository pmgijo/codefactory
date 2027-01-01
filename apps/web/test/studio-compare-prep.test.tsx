import type { StudioView } from "@codefactory/contracts";
import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { CompareProgress } from "@/components/studio/compare-status";
import { createMockClient } from "@/lib/api/mock";
import { renderWithClient } from "./utils";

const at = "2027-01-02T06:51:00.000Z";

it("shows the compare sorting the old rules before its first capability", async () => {
  const view = {
    doc: {
      updatedAt: at,
      domains: [],
      homeCheck: null,
      parityPrep: { step: "tagging", done: 12, total: 386, startedAt: at },
      parity: [
        {
          capabilityId: "c1",
          status: "checking",
          startedAt: at,
          finishedAt: null,
          before: "done",
          steps: null,
          failed: [],
          items: [],
        },
      ],
    },
  } as unknown as StudioView;
  renderWithClient(<CompareProgress projectId="p1" view={view} />, createMockClient());
  const box = within(await screen.findByTestId("studio-parity-comparing"));
  expect(box.getByText("Preparing: sorting rules by what they are about, 12 of 386")).toBeTruthy();
  expect(box.getByText(/preparing the rules first/)).toBeTruthy();
  // Its earlier results are kept and counted, not lost.
  expect(box.getByText(/plus 1 compared before and kept/)).toBeTruthy();
});
