import type { QueuedMessage, Session, SessionUsage } from "@codefactory/contracts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionReviewSettings } from "@/components/settings/session-review-settings";
import { QueuedMessages } from "@/components/thread/queued-messages";
import { ThreadHeader } from "@/components/thread/thread-header";
import { mockUsageApi } from "@/components/usage/mock-data";
import { ReviewCostChip, reviewCostLabel, SessionCostChip } from "@/components/usage/session-cost";
import { ContextWindow } from "@/components/workbench/context-window";
import type { CodeFactoryClient } from "@/lib/api/client";
import { createMockClient } from "@/lib/api/mock";
import { renderWithClient } from "./utils";

/**
 * A review runs in the session's own folder, so the session waits (§9): the queued notice, Cancel
 * review, the line for what its reviews cost, and the project's switch for the default review.
 */

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

afterEach(() => vi.clearAllMocks());

const TS = "2026-11-30T10:00:00.000Z";
const session = (over: Partial<Session> = {}) =>
  ({ id: "s-q", provider: "claude", role: "agent", ...over }) as Session;
const queued = (id: string, text: string): QueuedMessage => ({
  id,
  sessionId: "s-q",
  input: { text, attachments: [] },
  from: "user",
  createdAt: TS,
});
const hold = { sessionId: "r1", provider: "codex", auto: false, startedAt: TS };

/** The mock client, with the session's detail and queue as the test wants them. */
function clientWith(opts: {
  review?: typeof hold | null;
  messages?: QueuedMessage[];
  cancel?: () => Promise<{ cancelled: number }>;
}): CodeFactoryClient {
  const client = createMockClient();
  return {
    ...client,
    // The mock only knows its own fixture sessions: this one's detail is built here.
    getSessionDetail: async (id) => ({
      session: session({ id }),
      usage: null,
      followups: null,
      startMeta: null,
      queuedMessages: opts.messages?.length ?? 0,
      review: opts.review ?? null,
    }),
    cancelReview: opts.cancel ?? (async () => ({ cancelled: 1 })),
    queue: { ...client.queue, list: async () => opts.messages ?? [] },
  } as CodeFactoryClient;
}

describe("a session held by a review in its folder", () => {
  it("says the review is running and the message is queued, with Cancel review", async () => {
    renderWithClient(
      <QueuedMessages session={session()} running={false} />,
      clientWith({ review: hold, messages: [queued("a", "One more thing")] }),
    );
    const notice = await screen.findByTestId("review-hold");
    expect(notice.textContent).toContain("Review running: your message is queued");
    expect(screen.getByRole("button", { name: "Cancel review" })).toBeTruthy();
    // The queue says what it waits for.
    expect(screen.getByText("· sent when the review ends")).toBeTruthy();
    expect(screen.getByText("One more thing")).toBeTruthy();
  });

  it("counts the messages, and says whose review it is when CodeFactory started it", async () => {
    renderWithClient(
      <QueuedMessages session={session()} running={false} />,
      clientWith({
        review: { ...hold, auto: true },
        messages: [queued("a", "one"), queued("b", "two")],
      }),
    );
    const notice = await screen.findByTestId("review-hold");
    expect(notice.textContent).toContain("Review running: your 2 messages are queued");
    expect(notice.textContent).toContain("CodeFactory started it for this pull request");
  });

  it("shows the notice with nothing queued, and nothing at all without a review", async () => {
    const view = renderWithClient(
      <QueuedMessages session={session()} running={false} />,
      clientWith({ review: hold }),
    );
    expect((await screen.findByTestId("review-hold")).textContent).toContain(
      "a message you send is queued",
    );
    view.unmount();
    renderWithClient(
      <QueuedMessages session={session()} running={false} />,
      clientWith({ review: null }),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByTestId("review-hold")).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel review" })).toBeNull();
  });

  it("cancels the review through the client, and says when none was running", async () => {
    const cancel = vi.fn(async () => ({ cancelled: 0 }));
    renderWithClient(
      <QueuedMessages session={session()} running={false} />,
      clientWith({ review: hold, messages: [queued("a", "hello")], cancel }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Cancel review" }));
    await waitFor(() => expect(cancel).toHaveBeenCalledWith("s-q"));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("No review was running"));
  });

  it("tells the person when cancelling fails", async () => {
    const cancel = vi.fn(async () => {
      throw new Error("The runner is away");
    });
    renderWithClient(
      <QueuedMessages session={session()} running={false} />,
      clientWith({ review: hold, cancel }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Cancel review" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Couldn't cancel the review", {
        description: "The runner is away",
      }),
    );
  });
});

const totals = (over: Partial<SessionUsage["totals"]> = {}): SessionUsage["totals"] => ({
  inputTokens: 1_000,
  outputTokens: 200,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  reasoningTokens: 0,
  costUsd: 0.4,
  estimatedCostUsd: 0,
  unpricedTurns: 0,
  turns: 1,
  sessions: 1,
  cacheHitRate: null,
  ...over,
});
const usage = (reviews?: SessionUsage["reviews"]): SessionUsage => ({
  sessionId: "s-q",
  totals: totals({ costUsd: 1.25 }),
  billing: "api",
  turns: [],
  subagents: [],
  ...(reviews ? { reviews } : {}),
});

describe("what a session's reviews cost", () => {
  it("is a line of its own: one review, several, estimated, unpriced, or not yet used", () => {
    expect(reviewCostLabel(usage())).toBeNull();
    expect(reviewCostLabel(usage({ sessions: 1, totals: totals() }))).toBe("+ review ≈ $0.40");
    expect(reviewCostLabel(usage({ sessions: 2, totals: totals({ costUsd: 0.5 }) }))).toBe(
      "+ 2 reviews ≈ $0.50",
    );
    const estimated = usage({ sessions: 1, totals: totals({ estimatedCostUsd: 0.4 }) });
    expect(reviewCostLabel(estimated)).toBe("+ review ≈ $0.40");
    const unpriced = usage({ sessions: 1, totals: totals({ unpricedTurns: 1 }) });
    expect(reviewCostLabel(unpriced)).toBe("+ review, not priced");
    // No priced turn: a state, never a bare "+ review".
    const none = totals({ turns: 0, costUsd: 0 });
    expect(reviewCostLabel(usage({ sessions: 1, totals: none }))).toBe(
      "+ review, nothing spent yet",
    );
    expect(reviewCostLabel(usage({ sessions: 1, totals: none, stopped: 1 }))).toBe(
      "+ review, cancelled, nothing spent",
    );
    expect(reviewCostLabel(usage({ sessions: 2, totals: none, stopped: 2 }))).toBe(
      "+ 2 reviews, cancelled, nothing spent",
    );
    // One of two stopped, the other not started: not all cancelled.
    expect(reviewCostLabel(usage({ sessions: 2, totals: none, stopped: 1 }))).toBe(
      "+ 2 reviews, nothing spent yet",
    );
  });

  it("shows beside the session's cost, and nothing for a session never reviewed", async () => {
    const withReviews = usage({ sessions: 1, totals: totals() });
    const view = renderWithClient(<ReviewCostChip sessionId="s-q" />, createMockClient(), {});
    await new Promise((resolve) => setTimeout(resolve, 50));
    // The mock's own usage data has no reviews: no line.
    expect(screen.queryByTestId("review-cost")).toBeNull();
    view.unmount();
    expect(withReviews.totals.costUsd).toBe(1.25);
    expect(withReviews.reviews?.totals.costUsd).toBe(0.4);
  });
});

describe("the thread header while a review holds the session", () => {
  const agent = (status: Session["status"]) => session({ status, projectId: "p-storefront" });
  const header = (status: Session["status"], running: boolean, review: typeof hold | null) =>
    renderWithClient(
      <ThreadHeader session={agent(status)} running={running} />,
      clientWith({ review }),
      { withRouter: true },
    );

  it("says Review running instead of Idle, and Idle again when the review ends", async () => {
    const view = header("idle", false, hold);
    await waitFor(() =>
      expect(screen.getByTestId("session-status").textContent).toBe("Review running"),
    );
    view.unmount();
    header("idle", false, null);
    await waitFor(() => expect(screen.getByTestId("session-status").textContent).toBe("Idle"));
  });

  it("keeps the status of a session that is working or needs you", async () => {
    const view = header("running", true, hold);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(screen.getByTestId("session-status").textContent).toBe("Working");
    view.unmount();
    header("waiting", false, hold);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(screen.getByTestId("session-status").textContent).toBe("Needs you");
  });
});

describe("where the review's cost shows when the header is narrow", () => {
  /** The ledger answers with `reviews`; the mock usage API is what the web tests use. */
  const answer = (reviews: SessionUsage["reviews"]) =>
    vi.spyOn(mockUsageApi, "session").mockResolvedValue(usage(reviews));

  it("is a line in Session details, under the session's own cost", async () => {
    answer({ sessions: 1, totals: totals() });
    renderWithClient(<ContextWindow session={session()} />, createMockClient(), {
      withRouter: true,
    });
    expect((await screen.findByTestId("details-review-cost")).textContent).toBe("+ review ≈ $0.40");
    expect(screen.getByTestId("details-cost").textContent).not.toContain("0.40");
  });

  it("says a cancelled review spent nothing, and shows nothing for a session never reviewed", async () => {
    const none = totals({ turns: 0, costUsd: 0 });
    answer({ sessions: 1, totals: none, stopped: 1 });
    const view = renderWithClient(<ContextWindow session={session()} />, createMockClient(), {
      withRouter: true,
    });
    expect((await screen.findByTestId("details-review-cost")).textContent).toBe(
      "+ review, cancelled, nothing spent",
    );
    view.unmount();
    answer(undefined);
    renderWithClient(<ContextWindow session={session()} />, createMockClient(), {
      withRouter: true,
    });
    await screen.findByTestId("details-cost");
    expect(screen.queryByTestId("details-review-cost")).toBeNull();
  });

  it("is also in the cost chip's tooltip, which stays when the review's chip is clipped", async () => {
    answer({ sessions: 1, totals: totals() });
    renderWithClient(<SessionCostChip sessionId="s-q" />, createMockClient(), {});
    fireEvent.focus(await screen.findByTestId("session-cost"));
    const tip = await screen.findAllByTestId("review-cost-tip");
    expect(tip[0]?.textContent).toContain("+ review ≈ $0.40");
    expect(tip[0]?.textContent).toContain("not part of this figure");
  });
});

describe("the project's switch for the default review", () => {
  it("lists Assisted and Manual projects, each on or off by its default, and changes one", async () => {
    const client = createMockClient();
    const update = vi.fn(client.updateProject.bind(client));
    renderWithClient(<SessionReviewSettings />, { ...client, updateProject: update });
    const manual = await screen.findByRole("switch", {
      name: "Review notes-cli's sessions' pull requests by themselves",
    });
    const assisted = screen.getByRole("switch", {
      name: "Review Billing API's sessions' pull requests by themselves",
    });
    // Assisted is on by default, Manual off; a factory project isn't listed.
    expect(assisted.getAttribute("aria-checked")).toBe("true");
    expect(manual.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("switch", { name: /Storefront/ })).toBeNull();
    expect(screen.getAllByText(/the default for this project/)).toHaveLength(2);
    fireEvent.click(manual);
    await waitFor(() => expect(update).toHaveBeenCalledWith("p-notes", { sessionReview: true }));
    await waitFor(() => expect(manual.getAttribute("aria-checked")).toBe("true"));
    fireEvent.click(assisted);
    await waitFor(() => expect(update).toHaveBeenCalledWith("p-billing", { sessionReview: false }));
  });

  it("puts the switch back and says why when the change is refused", async () => {
    const client = createMockClient();
    const update = vi.fn(async () => {
      throw new Error("Not allowed");
    });
    renderWithClient(<SessionReviewSettings />, { ...client, updateProject: update });
    const manual = await screen.findByRole("switch", {
      name: "Review notes-cli's sessions' pull requests by themselves",
    });
    fireEvent.click(manual);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await waitFor(() => expect(manual.getAttribute("aria-checked")).toBe("false"));
  });
});
