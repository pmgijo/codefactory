import type { Session } from "@codefactory/contracts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SpecCard } from "@/components/thread/spec-card";
import { createMockClient } from "@/lib/api/mock";
import { buildStartRequest } from "@/lib/new-session";
import { renderWithClient } from "./utils";

const proposed = (over: Partial<NonNullable<Session["spec"]>> = {}) =>
  ({
    id: "s-spec-demo",
    spec: {
      state: "proposed",
      version: 1,
      text: "Add a **CSV export**",
      criteria: ["Returns text/csv", "Empty: header only"],
      editedByUser: false,
      feedback: null,
      updatedAt: null,
      approvedAt: null,
      ...over,
    },
  }) as Session;

describe("the Spec card", () => {
  const owed = (over: Partial<Session>) =>
    ({
      id: "s-owed",
      status: "running",
      pr: null,
      archivedAt: null,
      spec: { ...proposed().spec, state: "waiting" },
      ...over,
    }) as Session;

  it("says the spec is being written only while the agent works", () => {
    const { unmount } = renderWithClient(<SpecCard session={owed({})} />, createMockClient());
    expect(screen.getByText("Being written")).toBeTruthy();
    unmount();
    renderWithClient(<SpecCard session={owed({ status: "idle" })} />, createMockClient());
    expect(screen.queryByText("Being written")).toBeNull();
    expect(screen.getByText("Not handed in")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Ask for the spec/ })).toBeTruthy();
  });

  it("goes once the work is over without a spec", () => {
    const merged = owed({
      status: "idle",
      pr: { number: 3, url: "https://x/3", state: "merged" },
    });
    renderWithClient(<SpecCard session={merged} />, createMockClient());
    expect(screen.queryByTestId("spec-card")).toBeNull();
  });

  it("shows the spec and its numbered criteria for approval", () => {
    renderWithClient(<SpecCard session={proposed()} />, createMockClient());
    expect(screen.getByText("Ready for your approval")).toBeTruthy();
    const list = screen.getByTestId("spec-criteria");
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["1Returns text/csv", "2Empty: header only"]);
    expect(screen.getByRole("button", { name: /Approve and build/ })).toBeTruthy();
  });

  it("approves with the person's edits", async () => {
    const client = createMockClient();
    const decide = vi.spyOn(client, "decideSpec").mockResolvedValue({
      spec: proposed().spec as NonNullable<Session["spec"]>,
    });
    renderWithClient(<SpecCard session={proposed()} />, client);
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    fireEvent.change(screen.getByLabelText("Criterion 2"), {
      target: { value: "Empty: 200 with header" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add criterion/ }));
    fireEvent.change(screen.getByLabelText("Criterion 3"), {
      target: { value: "Paged at 1,000 rows" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Done editing" }));
    fireEvent.click(screen.getByRole("button", { name: /Approve with edits and build/ }));
    await waitFor(() => expect(decide).toHaveBeenCalled());
    expect(decide.mock.calls[0]?.[1]).toEqual({
      decision: "approve",
      version: 1,
      text: "Add a **CSV export**",
      criteria: ["Returns text/csv", "Empty: 200 with header", "Paged at 1,000 rows"],
    });
  });

  it("asks for changes with a note, and shows the other states in one line", async () => {
    const client = createMockClient();
    const decide = vi.spyOn(client, "decideSpec").mockResolvedValue({
      spec: proposed().spec as NonNullable<Session["spec"]>,
    });
    const { unmount } = renderWithClient(<SpecCard session={proposed()} />, client);
    fireEvent.click(screen.getByRole("button", { name: "Request changes" }));
    fireEvent.change(screen.getByLabelText("What to change"), { target: { value: "Add paging" } });
    fireEvent.click(screen.getByRole("button", { name: /Send changes/ }));
    await waitFor(() =>
      expect(decide.mock.calls[0]?.[1]).toEqual({
        decision: "request_changes",
        version: 1,
        feedback: "Add paging",
      }),
    );
    unmount();
    const writing = { ...proposed({ state: "waiting" }), status: "running" } as Session;
    renderWithClient(<SpecCard session={writing} />, createMockClient());
    expect(screen.getByText("Being written")).toBeTruthy();
  });
});

describe("New session's Spec first switch", () => {
  it("asks the server for Spec first only when it is on", () => {
    const resolved = {
      autonomy: "auto",
      planMode: false,
      specFirst: true,
      untilChecksPass: false,
      checkRounds: 3,
      workspace: "worktree",
      provider: null,
      model: null,
      effort: null,
    } as never;
    expect(buildStartRequest("p1", { text: "x" }, resolved, "")).toMatchObject({ specFirst: true });
    const off = { ...(resolved as object), specFirst: false } as never;
    expect(buildStartRequest("p1", { text: "x" }, off, "")).not.toHaveProperty("specFirst");
  });
});
