import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LoadedConfig } from "@/components/workbench/loaded-config";
import { createMockClient } from "@/lib/api/mock";
import { makeSession } from "@/lib/api/mock/fixtures/helpers";
import { renderWithClient } from "./utils";

const session = makeSession({
  id: "s1",
  projectId: "p-storefront",
  role: "agent",
  status: "idle",
  provider: "claude",
  purpose: "Test",
  workKey: "test:s1",
});

describe("What's loaded, as the agent reported it", () => {
  it("says where the list comes from and shows plugins and reported-only skills", async () => {
    renderWithClient(<LoadedConfig session={session} />, createMockClient(), { withRouter: true });
    expect((await screen.findByTestId("loaded-basis")).textContent).toContain(
      "As the agent reported it when the session started",
    );
    const plugins = await screen.findByTestId("loaded-plugins");
    expect(within(plugins).getByText("docs-tools")).toBeTruthy();
    const skills = screen.getByTestId("loaded-skills");
    expect(within(skills).getByText("docs-tools:review-docs")).toBeTruthy();
    expect(screen.getByText("general-purpose")).toBeTruthy();
  });
});
