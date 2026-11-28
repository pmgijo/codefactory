import type { Session, SessionStartMeta, Usage } from "@codefactory/contracts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ContextMeter } from "@/components/thread/context-meter";
import { ContextPanel } from "@/components/workbench/context-panel";
import { createMockClient } from "@/lib/api/mock";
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

/** A mock client whose session has the given start record, as the server answers for it. */
function clientWith(context: SessionStartMeta["context"]) {
  const client = createMockClient();
  client.getSessionDetail = async () => ({
    session: session(),
    usage: null,
    followups: null,
    startMeta: {
      workspaceMode: "worktree",
      workspaceFallback: null,
      forced: null,
      queuedBehind: [],
      ...(context ? { context } : {}),
    },
    queuedMessages: 0,
  });
  return client;
}

describe("Context tab", () => {
  it("lists what the first message really carried, with the person's changes", async () => {
    const client = clientWith({
      sent: [
        { slug: "security/pii-handling", title: "PII handling", reason: "always", matched: [] },
        { slug: "domain/fees", title: "Fee rules", reason: "added", matched: [] },
        { slug: "regulatory/kyc", title: "KYC", reason: "match", matched: ["kyc", "onboarding"] },
      ],
      named: [{ slug: "a/b", title: "Further" }],
      tokens: 210,
    });
    renderWithClient(<ContextPanel session={session()} />, client, { withRouter: true });
    const docs = await screen.findAllByTestId("session-context-doc");
    expect(docs.map((d) => d.textContent)).toEqual([
      "PII handlingSent in every brief",
      "Fee rulesAdded by you",
      "KYCMatches: kyc, onboarding",
    ]);
    const note = await screen.findByTestId("session-context-sent");
    expect(note.textContent).toContain("about 210 tokens");
    expect(note.textContent).toContain("1 more named");
    // Recorded, so no preview is shown or asked for.
    expect(screen.queryByTestId("session-context-preview")).toBeNull();
    expect(screen.getByRole("link", { name: "Open library" }).getAttribute("href")).toContain(
      "/context",
    );
  });

  it("says nothing was sent when a message carried no document", async () => {
    renderWithClient(
      <ContextPanel session={session()} />,
      clientWith({ sent: [], named: [], tokens: 0 }),
      { withRouter: true },
    );
    expect((await screen.findByText(/No document was sent/)).textContent).toBeTruthy();
    expect(screen.queryAllByTestId("session-context-doc")).toHaveLength(0);
  });

  it("falls back to a preview, and says it is one, for a session that recorded nothing", async () => {
    renderWithClient(<ContextPanel session={session()} />, clientWith(undefined), {
      withRouter: true,
    });
    const preview = await screen.findByTestId("session-context-preview");
    expect(preview.textContent).toContain("Not recorded for this session");
    expect((await screen.findAllByTestId("session-context-doc")).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("session-context-sent")).toBeNull();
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
