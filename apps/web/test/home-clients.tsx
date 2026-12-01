import type { GithubConnection, Snapshot } from "@codefactory/contracts";
import { beforeEach } from "vitest";
import type { CodeFactoryClient } from "@/lib/api/client";
import { createMockClient } from "@/lib/api/mock";
import { HomePage } from "@/routes/home";
import { useConnectionStore } from "@/stores/connection";
import { useLayoutStore } from "@/stores/layout";
import { renderWithClient } from "./utils";

/** Home with a mock client fitted to a test (§13): fresh install, projects, GitHub on or off. */

export const github = (connected: boolean): GithubConnection =>
  connected
    ? { connected: true, source: "gh", login: "leon", message: null }
    : { connected: false, source: null, login: null, message: "Run `gh auth login`" };

/** The mock client, as a fresh install (no projects, no Chief yet) unless told otherwise. */
export function client(opts: { projects?: boolean; github?: boolean } = {}): CodeFactoryClient {
  const base = createMockClient();
  return {
    ...base,
    getSnapshot: async (): Promise<Snapshot> => {
      const s = await base.getSnapshot();
      if (opts.projects) return s;
      return { ...s, projects: [], sessions: [], inbox: [] };
    },
    github: { ...base.github, connection: async () => github(opts.github ?? true) },
  };
}

export const renderHome = (c: CodeFactoryClient) =>
  renderWithClient(<HomePage />, c, { withRouter: true });

/** Chief docked and the server reachable, unless a test says otherwise. */
export function homeDefaults() {
  beforeEach(() => {
    // Chief's transcript scrolls to its end; jsdom has no Element.scrollTo.
    if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};
    useLayoutStore.setState({ chiefOpen: true });
    useConnectionStore.setState({ socket: "open", lostAt: null });
  });
}
