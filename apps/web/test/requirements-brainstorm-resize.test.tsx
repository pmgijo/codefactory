import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { RequirementsPage } from "@/routes/requirements";
import { BRAINSTORM_SHARE, useLayoutStore } from "@/stores/layout";
import { renderWithClient } from "./utils";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useLayoutStore.setState({ brainstormShare: BRAINSTORM_SHARE.default });
});

describe("requirements brainstorm divider", () => {
  it("resizes with pointer and keyboard, clamps, resets, and keeps the size across briefs", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
    vi.stubGlobal("PointerEvent", MouseEvent);
    useLayoutStore.setState({ brainstormShare: BRAINSTORM_SHARE.default });
    const client = createMockClient();
    const brief = await client.requirements.create("p-storefront", "First");
    const next = await client.requirements.create("p-storefront", "Second");
    const renderBrief = (id: string) =>
      renderWithClient(<RequirementsPage projectId="p-storefront" briefId={id} />, client, {
        withRouter: true,
      });
    const rendered = renderBrief(brief.id);
    const handle = await screen.findByRole("separator", { name: "Resize brainstorm panel" });
    handle.setPointerCapture = vi.fn();
    fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 400, pointerId: 1 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(useLayoutStore.getState().brainstormShare).toBeCloseTo(0.625);
    expect(
      document
        .getElementById("requirements-brainstorm")
        ?.style.getPropertyValue("--brainstorm-width"),
    ).toBe("62.5%");

    fireEvent.keyDown(handle, { key: "End" });
    expect(useLayoutStore.getState().brainstormShare).toBe(BRAINSTORM_SHARE.max);
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(useLayoutStore.getState().brainstormShare).toBeCloseTo(0.66);
    rendered.unmount();
    renderBrief(next.id);
    const nextHandle = await screen.findByRole("separator", { name: "Resize brainstorm panel" });
    expect(useLayoutStore.getState().brainstormShare).toBeCloseTo(0.66);
    fireEvent.doubleClick(nextHandle);
    expect(useLayoutStore.getState().brainstormShare).toBe(BRAINSTORM_SHARE.default);
    fireEvent.keyDown(nextHandle, { key: "Home" });
    expect(useLayoutStore.getState().brainstormShare).toBe(BRAINSTORM_SHARE.min);
  });
});
