import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DraftView } from "@/components/requirements/draft-view";
import { createMockClient } from "@/lib/api/mock";
import { renderWithClient } from "./utils";

describe("requirements draft review", () => {
  it("puts the requirements before expandable supporting details and exposes blocking questions", async () => {
    const client = createMockClient();
    const projectId = "p-storefront";
    const brief = await client.requirements.create(projectId, "Review");
    await client.requirements.addSource(projectId, brief.id, {
      from: "text",
      kind: "chat",
      title: "Workshop",
      text: "The team needs a digital top-up request.",
    });
    const view = await client.requirements.draft(projectId, brief.id, {});
    view.findings.push({ target: "Q-1", severity: "block", message: "Blocks approval." });
    renderWithClient(<DraftView projectId={projectId} view={view} onNext={() => {}} />, client);

    const overview = screen.getByText("Overview");
    const requirement = screen.getByTestId("requirement-R-1");
    const questions = screen.getByText("Questions").closest("details");
    const goals = screen.getByText("Goals").closest("details");
    if (!questions || !goals) throw new Error("Missing supporting sections");
    expect(
      overview.compareDocumentPosition(requirement) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      requirement.compareDocumentPosition(questions) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(questions.open).toBe(true);
    expect(goals.open).toBe(false);
    expect(within(requirement).getByText("Acceptance criteria")).toBeTruthy();
    expect(within(requirement).getByRole("button", { name: "Accept" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve" }).hasAttribute("disabled")).toBe(true);

    fireEvent.click(screen.getByText("Goals"));
    expect(goals.open).toBe(true);
    expect(screen.getByText("Most top-ups requested in the app")).toBeTruthy();
  });
});
