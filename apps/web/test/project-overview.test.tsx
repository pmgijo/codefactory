import type { FactoryWorkItem, GithubPr, Session } from "@codefactory/contracts";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { plainPrTitle } from "@/components/project/overview/section";
import { nowCount, workNow } from "@/components/project/overview/work-now";
import { createMockClient } from "@/lib/api/mock";
import { ProjectPage } from "@/routes/project";
import { renderWithClient } from "./utils";

/** A project's Overview (§13): what it leads with, and each piece of work listed once. */

const session = (id: string, status: Session["status"], pr: number | null = null) =>
  ({
    id,
    status,
    updatedAt: "2026-12-01T10:00:00Z",
    pr: pr ? { number: pr } : null,
  }) as unknown as Session;
const item = (id: string, sessionId: string | null, pr: number | null = null) =>
  ({
    id,
    sessionId,
    activeSessionId: null,
    reviewerSessionId: null,
    pr: pr ? { number: pr } : null,
  }) as unknown as FactoryWorkItem;
const pull = (number: number, sessionId: string | null = null) =>
  ({ id: `p:${number}`, number, sessionId }) as unknown as GithubPr;

describe("project overview", () => {
  it("opens on where the product stands and what needs you, with the decisions linked", async () => {
    renderWithClient(<ProjectPage projectId="p-storefront" tab="overview" />, createMockClient(), {
      withRouter: true,
    });
    const status = within(await screen.findByTestId("overview-status"));
    expect(status.getByText("6 to decide, 2 of 5 areas")).toBeTruthy();
    const needs = within(await screen.findByTestId("overview-needs-you"));
    expect(needs.getByRole("link", { name: /All 6 decisions/ }).getAttribute("href")).toContain(
      "page=review",
    );
  });

  it("lists a session, its factory item and its pull request once, working sessions first", () => {
    const work = workNow(
      [session("idle", "idle"), session("busy", "running", 7)],
      [item("a", "busy"), item("b", null, 8)],
      [pull(7), pull(8), pull(9), pull(10, "idle")],
    );
    expect(work.sessions.map((s) => s.id)).toEqual(["busy", "idle"]);
    expect(work.items.map((i) => i.id)).toEqual(["b"]);
    expect(work.prs.map((p) => p.number)).toEqual([9]);
    expect(nowCount(work)).toBe(4);
  });

  it("reads a pull request's title without its commit prefix", () => {
    expect(plainPrTitle("feat(web): split view")).toBe("Split view");
    expect(plainPrTitle("fix!: keep data")).toBe("Keep data");
    expect(plainPrTitle("Add a page: billing")).toBe("Add a page: billing");
  });
});
