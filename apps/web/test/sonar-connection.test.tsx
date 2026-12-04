import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SonarConnectionSettings } from "@/components/sonar/sonar-connection";
import { createMockClient } from "@/lib/api/mock";
import { renderWithClient } from "./utils";

describe("Sonar connection settings", () => {
  it("saves the raw token and rechecks after replacing or removing it", async () => {
    const client = createMockClient();
    const status = vi.spyOn(client.sonar, "status");
    const set = vi.spyOn(client.secrets, "set");
    const { queryClient } = renderWithClient(<SonarConnectionSettings />, client);
    await waitFor(() => expect(status).toHaveBeenCalled());
    await waitFor(() => expect(queryClient.getQueryData(["secrets"])).toBeDefined());
    const field = screen.getByLabelText("Sonar token");
    const save = async (value: string) => {
      fireEvent.change(field, { target: { value } });
      fireEvent.click(screen.getByRole("button", { name: /Save/ }));
      await waitFor(() => expect(set).toHaveBeenCalledWith("sonar.token", value.trim()));
      await waitFor(() => expect((field as HTMLInputElement).value).toBe(""));
    };
    await save("  squ_first  ");
    await screen.findByRole("button", { name: "Remove Sonar token" });
    const afterFirst = status.mock.calls.length;
    await save("squ_replacement");
    await waitFor(() => expect(status.mock.calls.length).toBeGreaterThan(afterFirst));
    const afterReplacement = status.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Remove Sonar token" }));
    await waitFor(() => expect(status.mock.calls.length).toBeGreaterThan(afterReplacement));
  });
});
