import type { FactoryItem } from "@codefactory/contracts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { InterviewForm } from "@/components/factory/interview-form";
import { createMockClient } from "@/lib/api/mock";
import { INTERVIEW_DEMO_ITEM } from "@/lib/api/mock/factory-interview";
import { renderWithClient } from "./utils";

/** The interview form (§10.1 Clarify): answers go out as options, text or the suggestion. */

/** The mock's storefront project, a software factory with the demo interview. */
const PROJECT = "p-storefront";

async function demoItem(): Promise<{
  item: FactoryItem;
  client: ReturnType<typeof createMockClient>;
}> {
  const client = createMockClient();
  const { item } = await client.factory.item(PROJECT, INTERVIEW_DEMO_ITEM);
  return { item, client };
}

describe("the interview form", () => {
  it("shows the open questions with their suggestions, and the answer read from the issue", async () => {
    const { item, client } = await demoItem();
    renderWithClient(<InterviewForm item={item} projectId={item.projectId} />, client);
    expect(screen.getAllByTestId("interview-question")).toHaveLength(3);
    expect(screen.getByText("blocking")).toBeTruthy();
    expect(screen.getByText(/suggested · context: invoices\/list-view/)).toBeTruthy();
    expect(screen.getByTestId("answer").textContent).toMatch(
      /A toast with a retry button\s*· a reply on the issue \(@maria-ops\)/,
    );
    expect(screen.getByTestId("interview-readings").textContent).toMatch(/understood as 3 A/);
  });

  it("sends what was picked, typed or taken, with the version shown", async () => {
    const { item, client } = await demoItem();
    const answer = vi.spyOn(client.factory, "answerInterview");
    renderWithClient(<InterviewForm item={item} projectId={item.projectId} />, client);
    const submit = screen.getByRole("button", { name: /Submit answers/ });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    const every = screen
      .getAllByRole("radio")
      .find((r) => r.closest("label")?.textContent?.includes("B. Every field of an invoice"));
    fireEvent.click(every as HTMLElement);
    fireEvent.click(
      screen.getAllByRole("button", { name: /Use the suggestion/ })[1] as HTMLElement,
    );
    fireEvent.click(submit);
    await waitFor(() => expect(answer).toHaveBeenCalled());
    expect(answer.mock.calls[0]?.[2]).toEqual({
      answers: [
        { questionId: "q1", option: 1 },
        { questionId: "q2", suggestion: true },
      ],
      restFromContext: false,
      version: item.interview?.askedAt,
    });
  });

  it("answers the rest from context in one click", async () => {
    const { item, client } = await demoItem();
    const answer = vi.spyOn(client.factory, "answerInterview");
    renderWithClient(<InterviewForm item={item} projectId={item.projectId} />, client);
    fireEvent.click(screen.getByRole("button", { name: /Answer the rest from context/ }));
    await waitFor(() => expect(answer).toHaveBeenCalled());
    expect(answer.mock.calls[0]?.[2]).toMatchObject({ answers: [], restFromContext: true });
    // In the mock, the blocking question took its sourced suggestion: the work goes on.
    const after = await client.factory.item(item.projectId, item.id);
    expect(after.item.interview?.state).toBe("closed");
    expect(after.item.interview?.questions.map((q) => q.answer?.by)).toEqual([
      "context",
      "assumption",
      "user",
    ]);
  });
});
