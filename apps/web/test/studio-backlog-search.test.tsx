import { StudioDoc, type StudioView } from "@codefactory/contracts";
import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { BacklogHeatmap } from "@/components/studio/backlog-heatmap";
import { BacklogList } from "@/components/studio/backlog-list";
import { createMockClient } from "@/lib/api/mock";
import { renderWithClient } from "./utils";

const at = "2027-01-02T07:00:00.000Z";
const story = (id: string, title: string, summary = "") => ({
  id,
  title,
  summary,
  status: "accepted",
});
const doc = StudioDoc.parse({
  projectId: "p1",
  createdAt: at,
  updatedAt: at,
  domains: [
    {
      id: "d1",
      name: "Lending",
      capabilities: [
        {
          id: "c1",
          name: "Loan insurance",
          epics: [
            {
              id: "e1",
              title: "Mortgage insurance",
              stories: [
                story("s1", "Quote the premium", "Adds LMI when the deposit is under 20%"),
                story("s2", "Show the premium on the offer"),
              ],
            },
          ],
        },
        {
          id: "c2",
          name: "Valuations",
          epics: [{ id: "e2", title: "Site visits", stories: [story("s3", "Book a visit")] }],
        },
      ],
    },
  ],
});
const view = {
  doc,
  progress: {},
  legacy: { inventory: [], scans: [] },
  handoff: { note: null },
} as unknown as StudioView;

it("lists accepted work, not an empty To decide tab, and finds it by keyword", async () => {
  renderWithClient(<BacklogList projectId="p1" view={view} />, createMockClient());
  const list = within(await screen.findByTestId("studio-list"));
  // Nothing waits for a yes, so the list opens on everything: the board's work shows here too.
  expect(list.getAllByRole("row")).toHaveLength(4);
  fireEvent.change(screen.getByLabelText("Search stories"), { target: { value: "lmi" } });
  expect(screen.getByRole("status").textContent).toBe("1 story matches");
  expect(list.getByText("Quote the premium")).toBeTruthy();
  expect(list.queryByText("Book a visit")).toBeNull();
});

it("keeps only the capabilities a keyword finds on the heatmap, and counts them", async () => {
  renderWithClient(<BacklogHeatmap projectId="p1" view={view} />, createMockClient());
  const map = within(await screen.findByTestId("studio-heatmap"));
  expect(map.getByText("Valuations")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Search the backlog"), { target: { value: "LMI" } });
  expect(screen.getByRole("status").textContent).toBe("1 capability and 1 story match");
  expect(map.getByText("Loan insurance")).toBeTruthy();
  expect(map.queryByText("Valuations")).toBeNull();
});
