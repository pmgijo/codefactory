import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { HomePage } from "@/routes/home";
import { CHIEF, useLayoutStore } from "@/stores/layout";
import { renderWithClient } from "./utils";

/** Chief's panel beside Home has a divider that drags like the sidebar's, and a wider default. */

const render = () => renderWithClient(<HomePage />, createMockClient(), { withRouter: true });

beforeEach(() => useLayoutStore.setState({ chiefOpen: true, chiefWidth: CHIEF.default }));

const drag = (handle: HTMLElement, from: number, to: number) => {
  // jsdom has no pointer capture; the handle only needs it to exist.
  handle.setPointerCapture = () => {};
  fireEvent.pointerDown(handle, { clientX: from, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientX: to, pointerId: 1 });
  fireEvent.pointerUp(handle, { pointerId: 1 });
};

describe("resizing Chief", () => {
  it("opens wider than before, at the width the layout keeps", async () => {
    render();
    const dock = await screen.findByTestId("home-chief-dock");
    expect(CHIEF.default).toBeGreaterThan(384);
    expect(dock.style.width).toBe(`${CHIEF.default}px`);
  });

  it("grows when the divider is dragged left and shrinks when dragged right", async () => {
    render();
    const handle = await screen.findByRole("separator", { name: "Resize Chief" });
    drag(handle, 800, 700);
    expect(useLayoutStore.getState().chiefWidth).toBe(CHIEF.default + 100);
    expect((await screen.findByTestId("home-chief-dock")).style.width).toBe(
      `${CHIEF.default + 100}px`,
    );
    drag(handle, 700, 900);
    expect(useLayoutStore.getState().chiefWidth).toBe(CHIEF.default - 100);
  });

  it("never goes past its limits, and double-click puts it back", async () => {
    render();
    const handle = await screen.findByRole("separator", { name: "Resize Chief" });
    drag(handle, 800, -5000);
    expect(useLayoutStore.getState().chiefWidth).toBe(CHIEF.max);
    drag(handle, 0, 9000);
    expect(useLayoutStore.getState().chiefWidth).toBe(CHIEF.min);
    fireEvent.doubleClick(handle);
    expect(useLayoutStore.getState().chiefWidth).toBe(CHIEF.default);
  });
});
