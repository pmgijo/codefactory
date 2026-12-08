import type { SecurityFinding, SecurityReport, SecuritySource } from "@codefactory/contracts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ProjectSecurity } from "@/components/security/security-issues";
import { createMockClient } from "@/lib/api/mock";
import { project } from "@/lib/api/mock/fixtures/world";
import { renderWithClient } from "./utils";

const finding = (
  source: SecuritySource,
  severity: SecurityFinding["severity"],
): SecurityFinding => ({
  source,
  id: source,
  title: `${source} finding`,
  severity,
  kind: "code",
  package: null,
  fix: null,
  refs: [],
  file: null,
  line: null,
  url: null,
  where: null,
  introducedAt: null,
});

describe("security source filter", () => {
  it("combines source and severity filters and only fixes visible selections", async () => {
    const client = createMockClient();
    const findings = [finding("snyk", "high"), finding("sonar", "medium"), finding("wiz", "low")];
    const report: SecurityReport = {
      fetchedAt: "2026-12-08T00:00:00.000Z",
      sources: findings.map((f) => ({
        source: f.source,
        state: "ok",
        error: null,
        findings: [f],
        total: 1,
      })),
    };
    vi.spyOn(client.security, "report").mockResolvedValue(report);
    const fix = vi.spyOn(client.security, "fix").mockResolvedValue({ sessionId: "test-session" });
    const p = project({
      id: "p-test",
      name: "Test",
      slug: "test",
      path: "C:\\test",
      security: { snyk: { targets: [{ id: "target", name: "target" }] } },
    });
    renderWithClient(<ProjectSecurity project={p} />, client, { withRouter: true });

    await screen.findByText("snyk finding");
    expect(screen.getByText("sonar finding")).toBeTruthy();
    expect(screen.queryByText("wiz finding")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /snyk finding/ }));
    const source = within(screen.getByRole("group", { name: "Filter by source" }));
    fireEvent.click(source.getByRole("button", { name: "SonarQube" }));
    expect(screen.queryByText("snyk finding")).toBeNull();
    expect(screen.getByText("sonar finding")).toBeTruthy();
    expect(screen.getByText("Snyk: 1 open")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Fix .*with a session/ }).hasAttribute("disabled"),
    ).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /sonar finding/ }));
    fireEvent.click(source.getByRole("button", { name: "Wiz" }));
    expect(screen.getByText("No open issues match these filters.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByText("wiz finding")).toBeTruthy();
    fireEvent.click(source.getByRole("button", { name: "All sources" }));
    expect(screen.getByText("snyk finding")).toBeTruthy();
    expect(screen.getByText("sonar finding")).toBeTruthy();
    expect(screen.getByText("wiz finding")).toBeTruthy();
    fireEvent.click(source.getByRole("button", { name: "SonarQube" }));
    fireEvent.click(screen.getByRole("button", { name: "Fix 1 with a session" }));
    await waitFor(() =>
      expect(fix).toHaveBeenCalledWith("p-test", { findings: [{ source: "sonar", id: "sonar" }] }),
    );
  });
});
