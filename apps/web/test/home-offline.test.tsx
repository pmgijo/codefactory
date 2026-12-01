import type { Snapshot } from "@codefactory/contracts";
import { act, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ServerOffline } from "@/components/home/server-offline";
import { OFFLINE_GRACE_MS, serverReach } from "@/lib/server-reach";
import { useConnectionStore } from "@/stores/connection";
import { client, homeDefaults, renderHome } from "./home-clients";

/** Home while the server can't be reached (§13): "Connecting…", then how to start it. */

homeDefaults();

describe("Home without the server", () => {
  it("says it is connecting for a moment, then that it can't reach the server", () => {
    expect(serverReach(true, null, 0)).toBe("online");
    expect(serverReach(false, 1000, 1000 + OFFLINE_GRACE_MS - 1)).toBe("connecting");
    expect(serverReach(false, 1000, 1000 + OFFLINE_GRACE_MS)).toBe("offline");
  });

  it("shows Connecting… rather than zeros on a normal load", async () => {
    useConnectionStore.setState({ socket: "connecting", lostAt: Date.now() });
    // The snapshot hasn't answered yet.
    renderHome({
      ...client({ projects: true }),
      getSnapshot: () => new Promise<Snapshot>(() => {}),
    });
    expect(await screen.findByTestId("home-connecting")).toBeTruthy();
    expect(screen.queryByTestId("home-offline")).toBeNull();
    expect(screen.queryByText(/agents? working/)).toBeNull();
  });

  it("shows the offline panel instead of zeros and an empty list, and Chief without a composer", async () => {
    useConnectionStore.setState({ socket: "closed", lostAt: Date.now() - 60_000 });
    renderHome(client({ projects: true }));
    expect(await screen.findByTestId("home-offline")).toBeTruthy();
    expect(screen.getByText("Can't reach the CodeFactory server", { selector: "h3" })).toBeTruthy();
    expect(screen.queryByText(/agents? working/)).toBeNull();
    expect(screen.queryByTestId("home-projects")).toBeNull();
    expect(screen.queryByTestId("home-get-started")).toBeNull();
    const dock = screen.getByTestId("home-chief-dock");
    expect(within(dock).getByTestId("chief-offline")).toBeTruthy();
    expect(within(dock).queryByRole("textbox")).toBeNull();

    // The connection comes back: everything appears, no reload.
    act(() => useConnectionStore.getState().setSocket("open"));
    expect(await screen.findByText(/agents? working/)).toBeTruthy();
    expect(await screen.findByTestId("home-projects")).toBeTruthy();
    expect(screen.queryByTestId("home-offline")).toBeNull();
  });

  it("tells each runtime how to start the server", () => {
    const text = (runtime: "desktop" | "checkout" | "installed") =>
      render(<ServerOffline runtime={runtime} />).container.textContent ?? "";
    expect(text("desktop")).toContain("Restart");
    expect(text("checkout")).toContain("pnpm dev");
    expect(text("installed")).toContain("codefactory doctor");
  });
});
