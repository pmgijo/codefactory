import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lastUserKey, PendingMessage } from "@/components/thread/pending-message";
import type { TimelineRow } from "@/lib/transcript/timeline";
import { usePendingSends } from "@/stores/pending-sends";

/**
 * A sent message shows at the end of the transcript until the agent records it: sending can take
 * seconds when the agent starts again, and the composer is empty by then.
 */

const user = (key: string) => ({ key, type: "user", item: {} }) as unknown as TimelineRow;
const SESSION = "s-1";

afterEach(() => {
  usePendingSends.setState({ pending: {} });
  vi.useRealTimers();
});

describe("a message on its way", () => {
  it("shows until a new user message arrives, not when earlier turns load above", () => {
    const onShow = vi.fn();
    const before = [user("u-1")];
    const { rerender } = render(
      <PendingMessage sessionId={SESSION} rows={before} onShow={onShow} />,
    );
    expect(screen.queryByTestId("pending-message")).toBeNull();

    act(() => {
      usePendingSends.getState().add(SESSION, { text: "Carry on", attachments: 0 });
    });
    expect(screen.getByTestId("pending-message").textContent).toContain("Carry on");
    expect(onShow).toHaveBeenCalledTimes(1);

    // Earlier turns load above: the last user message is the same, so it stays.
    rerender(
      <PendingMessage sessionId={SESSION} rows={[user("u-0"), ...before]} onShow={onShow} />,
    );
    expect(screen.getByTestId("pending-message")).toBeTruthy();

    // The agent records it: a new last user message, and the placeholder goes.
    rerender(
      <PendingMessage sessionId={SESSION} rows={[...before, user("u-2")]} onShow={onShow} />,
    );
    expect(screen.queryByTestId("pending-message")).toBeNull();
    expect(usePendingSends.getState().pending[SESSION]).toBeUndefined();
  });

  it("says the agent may be starting once it takes a while", () => {
    vi.useFakeTimers();
    render(<PendingMessage sessionId={SESSION} rows={[]} onShow={() => undefined} />);
    act(() => {
      usePendingSends.getState().add(SESSION, { text: "Hi", attachments: 1 });
    });
    const shown = () => screen.getByTestId("pending-message").textContent ?? "";
    expect(shown()).toContain("1 attachment");
    expect(shown()).not.toContain("starting the agent");
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(shown()).toContain("starting the agent can take a few seconds");
  });

  it("is cleared only by the send it belongs to", () => {
    const first = usePendingSends.getState().add(SESSION, { text: "one", attachments: 0 });
    usePendingSends.getState().add(SESSION, { text: "two", attachments: 0 });
    usePendingSends.getState().clear(SESSION, first);
    expect(usePendingSends.getState().pending[SESSION]?.text).toBe("two");
  });

  it("finds the last user message", () => {
    expect(lastUserKey([])).toBeNull();
    expect(lastUserKey([user("a"), { key: "x", type: "turn-end" } as TimelineRow])).toBe("a");
  });
});
