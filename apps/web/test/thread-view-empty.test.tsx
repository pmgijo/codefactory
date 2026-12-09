import type { Session } from "@codefactory/contracts";
import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThreadView } from "@/components/thread/thread-view";
import { createMockClient } from "@/lib/api/mock";
import { makeSession } from "@/lib/api/mock/fixtures/helpers";
import { useNewSessionStore } from "@/stores/new-session";
import { useTranscriptsStore } from "@/stores/transcripts";
import { renderWithClient } from "./utils";

vi.mock("@/components/composer/composer", () => ({ SessionComposer: () => null }));
vi.mock("@/components/thread/thread-header", () => ({ ThreadHeader: () => null }));
vi.mock("@/components/thread/session-rail-strip", () => ({ SessionRailStrip: () => null }));
vi.mock("@/components/thread/mcp-notice", () => ({ McpNotice: () => null }));
vi.mock("@/components/thread/spec-card", () => ({ SpecCard: () => null }));
vi.mock("@/components/thread/merged-cleanup", () => ({ MergedCleanup: () => null }));
vi.mock("@/components/thread/queued-messages", () => ({ QueuedMessages: () => null }));
vi.mock("@/components/thread/transcript", () => ({ Transcript: () => <div>Transcript</div> }));
vi.mock("@/components/thread/messages", () => ({
  UserMessage: ({ item }: { item: { input: { text: string } } }) => <div>{item.input.text}</div>,
}));

afterEach(() => {
  useTranscriptsStore.setState({ byId: {} });
  useNewSessionStore.setState({ firstMessages: {} });
});

function renderSession(status: Session["status"], options: { startError?: string } = {}) {
  const session = makeSession({
    id: "s-empty",
    role: "agent",
    status,
    provider: "fake",
    purpose: "Empty session",
    workKey: "empty",
    rootThreadId: null,
    startError: options.startError ? { message: options.startError } : null,
  });
  const base = createMockClient();
  const client = {
    ...base,
    getSnapshot: async () => ({
      ...(await base.getSnapshot()),
      sessions: [session],
    }),
    getSessionSnapshot: async () => ({
      seq: 1,
      session,
      threads: [],
      turns: [],
      items: [],
      earlierTurns: 0,
    }),
  };
  return renderWithClient(
    <ThreadView sessionId={session.id} empty={<div>No messages yet</div>} />,
    client,
  );
}

describe("empty session transcript", () => {
  it("explains a stopped session instead of loading forever", async () => {
    const { container } = renderSession("stopped");
    expect(await screen.findByText("Session stopped")).toBeTruthy();
    expect(screen.getByText(/No conversation was recorded/)).toBeTruthy();
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
  });

  it("shows a known startup error", async () => {
    renderSession("failed", { startError: "Provider unavailable" });
    expect(await screen.findByText("Session failed")).toBeTruthy();
    expect(screen.getByText(/Provider unavailable/)).toBeTruthy();
  });

  it.each(["starting", "queued", "idle"] as const)(
    "shows the supplied empty state for a %s session without a thread",
    async (status) => {
      renderSession(status);
      expect(await screen.findByText("No messages yet")).toBeTruthy();
    },
  );

  it("does not imply a cached first message was delivered when the session stopped", async () => {
    useNewSessionStore.getState().setFirstMessage("s-empty", { text: "Build this" });
    renderSession("stopped");
    expect(await screen.findByText("Build this")).toBeTruthy();
    expect(await screen.findByText(/This message may not have been delivered/)).toBeTruthy();
  });
});
