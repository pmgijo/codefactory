import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SessionStrip } from "@/components/shell/top-bar/session-strip";
import { createMockClient } from "@/lib/api/mock";
import { useOpenSessionsStore } from "@/stores/open-sessions";
import { renderWithClient } from "./utils";

describe("Home on the tab strip", () => {
  it("is the first tab, always there and with no close button, even with no session open", async () => {
    useOpenSessionsStore.setState({ ids: [] });
    renderWithClient(<SessionStrip />, createMockClient(), { withRouter: true });
    const strip = await screen.findByRole("navigation", { name: "Open sessions" });
    const home = within(strip).getByTestId("home-tab");
    expect(strip.firstElementChild).toBe(home);
    expect(within(home).getByRole("link", { name: /Home/ })).toBeTruthy();
    expect(within(home).queryByRole("button", { name: /Close/ })).toBeNull();
  });
});
