import type { SetupCheck } from "@codefactory/contracts";
import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { chiefSuggestions } from "@/components/home/chief-suggestions";
import { providers } from "@/lib/api/mock/fixtures/world";
import { agentReadiness } from "@/lib/first-run";
import { getDraft, useComposerStore } from "@/stores/composer";
import { client, homeDefaults, renderHome } from "./home-clients";

/** Home's Get started checklist and Chief's first suggestions (§13). */

homeDefaults();

const check = (id: SetupCheck["id"], ok: boolean): SetupCheck => ({
  id,
  label: id,
  state: ok ? "ok" : "missing",
  installed: true,
  version: "1.0.0",
  executablePath: null,
  loggedIn: ok,
  authMethod: null,
  account: null,
  loginExpiresAt: null,
  message: ok ? "Signed in" : "Installed but not signed in",
  fix: null,
  durationMs: 1,
});

describe("Get started", () => {
  it("stands in for the empty project list, each step ticked from live data", async () => {
    renderHome(client({ github: true }));
    expect(await screen.findByTestId("home-get-started")).toBeTruthy();
    expect(screen.queryByTestId("home-projects")).toBeNull();
    const step = (id: string) => screen.getByTestId(`get-started-${id}`);
    expect(step("project").dataset.done).toBe("false");
    expect(step("mode").dataset.done).toBe("false");
    // The mock machine has Claude Code signed in; GitHub is connected.
    await expect.poll(() => step("agents").dataset.done).toBe("true");
    expect(step("agents").textContent).toContain("Ready: Claude Code");
    await expect.poll(() => step("github").dataset.done).toBe("true");
    expect(step("github").textContent).toContain("Signed in as leon");
  });

  it("leaves Connect GitHub open while GitHub isn't connected", async () => {
    renderHome(client({ github: false }));
    const step = await screen.findByTestId("get-started-github");
    await expect.poll(() => step.textContent).toContain("gh auth login");
    expect(step.dataset.done).toBe("false");
  });

  it("is gone once there is a project", async () => {
    renderHome(client({ projects: true }));
    expect(await screen.findByTestId("home-projects")).toBeTruthy();
    expect(screen.queryByTestId("home-get-started")).toBeNull();
  });

  it("counts an agent only when a provider that needs a sign-in can run", () => {
    const runner = {
      state: "connected" as const,
      runnerId: "r",
      version: "1",
      lastError: null,
      providers,
    };
    const claude = providers.find((p) => p.id === "claude");
    if (!claude) throw new Error("no Claude fixture");
    // Not before the checks answer.
    expect(agentReadiness(runner, undefined).done).toBe(false);
    expect(agentReadiness(runner, [check("claude", true)]).done).toBe(true);
    // A scripted provider that needs no sign-in isn't a real agent.
    const scripted = {
      ...runner,
      providers: [{ ...claude, capabilities: { ...claude.capabilities, credentialFree: true } }],
    };
    expect(agentReadiness(scripted, [check("claude", true)]).done).toBe(false);
    // Installed but signed out: not done, and says why.
    const signedOut = agentReadiness({ ...runner, providers: [claude] }, [check("claude", false)]);
    expect(signedOut.done).toBe(false);
    expect(signedOut.notReady[0]?.reason).toBe("Not signed in");
    // A runner that isn't connected reports nothing.
    expect(agentReadiness({ ...runner, state: "starting" }, [check("claude", true)]).done).toBe(
      false,
    );
  });
});

describe("Chief's first suggestions", () => {
  it("fit what exists, with GitHub triage only when GitHub is connected", () => {
    const texts = (projects: number, gh: boolean) =>
      chiefSuggestions({ projects, github: gh }).map((s) => s.text);
    expect(texts(0, false)).toContain("Set up my first project");
    expect(texts(0, false)).not.toContain("Triage my open GitHub issues");
    expect(texts(0, true)).toContain("Triage my open GitHub issues");
    expect(texts(2, true)).toContain("What's running across my projects?");
    expect(texts(2, true)).not.toContain("Set up my first project");
    for (const n of [0, 2])
      for (const gh of [false, true]) {
        expect(texts(n, gh).length).toBeGreaterThanOrEqual(3);
        expect(texts(n, gh).length).toBeLessThanOrEqual(4);
      }
  });

  it("fill Chief's composer and focus it", async () => {
    useComposerStore.setState({ drafts: {} });
    renderHome(client({ github: true }));
    const dock = await screen.findByTestId("home-chief-dock");
    expect(await within(dock).findByRole("button", { name: "Triage my open GitHub issues" }));
    const focusBefore = useComposerStore.getState().focusToken;
    fireEvent.click(within(dock).getByRole("button", { name: "What can you do?" }));
    expect(getDraft(useComposerStore.getState(), "role:orchestrator").text).toBe(
      "What can you do?",
    );
    expect(useComposerStore.getState().focusToken).toBe(focusBefore + 1);
  });

  it("hide GitHub triage without GitHub", async () => {
    renderHome(client({ github: false }));
    const dock = await screen.findByTestId("home-chief-dock");
    expect(await within(dock).findByRole("button", { name: "What can you do?" })).toBeTruthy();
    await screen.findByText(/gh auth login/);
    expect(within(dock).queryByRole("button", { name: "Triage my open GitHub issues" })).toBeNull();
  });
});
