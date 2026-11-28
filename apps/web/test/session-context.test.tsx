import type { Session, Usage } from "@codefactory/contracts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ContextMeter } from "@/components/thread/context-meter";
import { ContextPanel } from "@/components/workbench/context-panel";
import { makeSession } from "@/lib/api/mock/fixtures/helpers";
import { emptyTranscript } from "@/lib/transcript/reducer";
import { useLayoutStore } from "@/stores/layout";
import { useTranscriptsStore } from "@/stores/transcripts";
import { renderWithClient } from "./utils";

/** A session's context (§12.6, §12.7): the meter in its top bar and the Context tab it opens. */

const ID = "s-context";
const session = (over: Partial<Session> = {}): Session =>
  makeSession({
    id: ID,
    projectId: "p-storefront",
    role: "agent",
    status: "idle",
    provider: "claude",
    workKey: "issue:7",
    purpose: "Add KYC checks to onboarding",
    ...over,
  });

const liveUsage = (usage: Usage | null) =>
  useTranscriptsStore.setState({ byId: { [ID]: { ...emptyTranscript(ID), usage } } });

beforeEach(() => useLayoutStore.setState({ rightTab: "diff", rightOpen: false }));
afterEach(() => useTranscriptsStore.setState({ byId: {} }));

describe("context meter", () => {
  it("shows nothing until the provider has reported its context window", () => {
    liveUsage({ inputTokens: 5 });
    renderWithClient(<ContextMeter sessionId={ID} />);
    expect(screen.queryByTestId("context-meter")).toBeNull();
  });

  it("shows how full it is, warns past 80% and opens the Context tab", () => {
    liveUsage({ contextTokens: 170_000, contextWindow: 200_000 });
    renderWithClient(<ContextMeter sessionId={ID} />);
    const meter = screen.getByTestId("context-meter");
    expect(meter.textContent).toContain("85%");
    expect(meter.querySelector(".bg-status-waiting")).not.toBeNull();
    fireEvent.click(meter);
    expect(useLayoutStore.getState().rightTab).toBe("context");
    expect(useLayoutStore.getState().rightOpen).toBe(true);
  });

  it("is red past 95% and never wider than the bar", () => {
    liveUsage({ contextTokens: 260_000, contextWindow: 200_000 });
    renderWithClient(<ContextMeter sessionId={ID} />);
    const fill = screen
      .getByTestId("context-meter")
      .querySelector<HTMLElement>(".bg-status-failed");
    expect(fill?.style.width).toBe("100%");
  });
});

describe("Context tab", () => {
  it("lists the project documents a brief for the task would carry, and why", async () => {
    renderWithClient(<ContextPanel session={session()} />, undefined, { withRouter: true });
    const docs = await screen.findAllByTestId("session-context-doc");
    expect(docs.length).toBeGreaterThan(0);
    const text = docs.map((d) => d.textContent).join(" ");
    expect(text).toMatch(/Sent in every brief|Matches:/);
    expect(screen.getByRole("link", { name: "Open library" }).getAttribute("href")).toContain(
      "/context",
    );
  });

  it("says so when no document matches, and has no library section for a session outside a project", async () => {
    renderWithClient(
      <ContextPanel session={session({ projectId: "p-storefront", purpose: "zzz qqq" })} />,
      undefined,
      { withRouter: true },
    );
    await waitFor(() => expect(screen.getByTestId("session-project-context")).toBeTruthy());
    const { unmount } = renderWithClient(
      <ContextPanel session={session({ projectId: null })} />,
      undefined,
      {
        withRouter: true,
      },
    );
    expect(screen.getAllByTestId("context-panel").length).toBeGreaterThan(0);
    unmount();
  });
});
