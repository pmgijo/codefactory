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
    const findings = [
      { ...finding("snyk", "high"), kind: "dependency" as const, refs: ["CVE-123"] },
      { ...finding("sonar", "medium"), file: "src/example.ts" },
      finding("wiz", "info"),
    ];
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
    expect(screen.getByText("Tick a visible issue to start a fix session.")).toBeTruthy();
    expect(screen.getByText("sonar finding")).toBeTruthy();
    expect(screen.queryByText("wiz finding")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /snyk finding/ }));
    fireEvent.change(screen.getByRole("combobox", { name: "Filter by category" }), {
      target: { value: "code" },
    });
    expect(screen.queryByText("snyk finding")).toBeNull();
    expect(
      screen.getByText("1 selected issue is hidden by filters and won't be sent."),
    ).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "Filter by category" }), {
      target: { value: "all" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Search security issues" }), {
      target: { value: "cve-123" },
    });
    expect(screen.getByText("snyk finding")).toBeTruthy();
    expect(screen.queryByText("sonar finding")).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Search security issues" }), {
      target: { value: "EXAMPLE.TS" },
    });
    expect(screen.getByText("sonar finding")).toBeTruthy();
    expect(screen.queryByText("snyk finding")).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Search security issues" }), {
      target: { value: "" },
    });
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

  it("explains the batch limit and permits fixing a filtered selection", async () => {
    const client = createMockClient();
    const findings = Array.from({ length: 101 }, (_, index) => ({
      ...finding("snyk", "high"),
      id: `issue-${index}`,
      title: `Issue ${index}`,
    }));
    vi.spyOn(client.security, "report").mockResolvedValue({
      fetchedAt: "2026-12-08T00:00:00.000Z",
      sources: [{ source: "snyk", state: "ok", error: null, findings, total: findings.length }],
    });
    const fix = vi.spyOn(client.security, "fix").mockResolvedValue({ sessionId: "test-session" });
    const p = project({
      id: "p-test",
      name: "Test",
      slug: "test",
      path: "C:\\test",
      security: { snyk: { targets: [{ id: "target", name: "target" }] } },
    });
    renderWithClient(<ProjectSecurity project={p} />, client, { withRouter: true });

    await screen.findByText("Issue 0");
    fireEvent.click(screen.getByRole("button", { name: "Select first 10" }));
    expect(screen.getByRole("button", { name: "Fix 10 with a session" })).toBeTruthy();
    expect(
      (screen.getByRole("checkbox", { name: /Issue 9(?!\d)/ }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (screen.getByRole("checkbox", { name: /Issue 10(?!\d)/ }) as HTMLInputElement).checked,
    ).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Select first 20" }));
    expect(screen.getByRole("button", { name: "Fix 20 with a session" })).toBeTruthy();
    for (const checkbox of screen.getAllByRole<HTMLInputElement>("checkbox")) {
      if (!checkbox.checked) fireEvent.click(checkbox);
    }
    expect(screen.getByText("Pick at most 100 visible issues for one session.")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Fix 101 with a session" }).hasAttribute("disabled"),
    ).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Search security issues" }), {
      target: { value: "issue-0" },
    });
    expect(
      screen.getByText("100 selected issues are hidden by filters and won't be sent."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Select first 10" }));
    expect(
      screen.getByText("100 selected issues are hidden by filters and won't be sent."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fix 1 with a session" }));
    await waitFor(() =>
      expect(fix).toHaveBeenCalledWith("p-test", {
        findings: [{ source: "snyk", id: "issue-0" }],
      }),
    );
  });
});
