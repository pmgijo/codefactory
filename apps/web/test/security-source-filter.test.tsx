import type { SecurityFinding, SecurityReportView, SecuritySource } from "@codefactory/contracts";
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
    const report: SecurityReportView = {
      fetchedAt: "2026-12-08T00:00:00.000Z",
      work: [],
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
    const findings = Array.from({ length: 26 }, (_, index) => ({
      ...finding("snyk", "high"),
      id: `issue-${index}`,
      title: `Issue ${index}`,
    }));
    vi.spyOn(client.security, "report").mockResolvedValue({
      fetchedAt: "2026-12-08T00:00:00.000Z",
      sources: [{ source: "snyk", state: "ok", error: null, findings, total: findings.length }],
      work: [],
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
    expect((screen.getByRole("checkbox", { name: /Issue 9/ }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((screen.getByRole("checkbox", { name: /Issue 10/ }) as HTMLInputElement).checked).toBe(
      false,
    );
    fireEvent.click(screen.getByRole("button", { name: "Select first 20" }));
    expect(screen.getByRole("button", { name: "Fix 20 with a session" })).toBeTruthy();
    for (const checkbox of screen.getAllByRole<HTMLInputElement>("checkbox")) {
      if (!checkbox.checked) fireEvent.click(checkbox);
    }
    expect(screen.getByText("Pick at most 25 visible issues for one session.")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Fix 26 with a session" }).hasAttribute("disabled"),
    ).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Search security issues" }), {
      target: { value: "issue-0" },
    });
    expect(
      screen.getByText("25 selected issues are hidden by filters and won't be sent."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Select first 10" }));
    expect(
      screen.getByText("25 selected issues are hidden by filters and won't be sent."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fix 1 with a session" }));
    await waitFor(() =>
      expect(fix).toHaveBeenCalledWith("p-test", {
        findings: [{ source: "snyk", id: "issue-0" }],
      }),
    );
  });

  it("shows which issues agents work on, and keeps them out of another fix", async () => {
    const client = createMockClient();
    const findings = [
      { ...finding("snyk", "high"), id: "busy", title: "Busy issue" },
      { ...finding("snyk", "high"), id: "free", title: "Free issue" },
      { ...finding("snyk", "high"), id: "left", title: "Left issue" },
    ];
    vi.spyOn(client.security, "report").mockResolvedValue({
      fetchedAt: "2026-12-08T00:00:00.000Z",
      sources: [{ source: "snyk", state: "ok", error: null, findings, total: findings.length }],
      work: [
        {
          source: "snyk",
          id: "busy",
          state: "fixing",
          itemId: "item-1",
          sessionId: null,
          title: "Snyk: Busy issue",
          reason: null,
        },
        {
          source: "snyk",
          id: "left",
          state: "left",
          itemId: "item-2",
          sessionId: null,
          title: "Snyk: Left issue",
          reason: "No fixed version yet",
        },
      ],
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

    await screen.findByText("Busy issue");
    expect(screen.getByText("Being fixed")).toBeTruthy();
    expect(screen.getByText("Left on purpose").getAttribute("title")).toContain(
      "No fixed version yet",
    );
    expect(screen.getByText("1 being worked on by agents")).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: /Busy issue/ }).hasAttribute("disabled")).toBe(
      true,
    );
    // Selecting skips the busy issue; a left one can still be picked by a person.
    fireEvent.click(screen.getByRole("button", { name: "Select first 10" }));
    fireEvent.click(screen.getByRole("button", { name: "Fix 2 with a session" }));
    await waitFor(() =>
      expect(fix).toHaveBeenCalledWith("p-test", {
        findings: [
          { source: "snyk", id: "free" },
          { source: "snyk", id: "left" },
        ],
      }),
    );
  });
});
