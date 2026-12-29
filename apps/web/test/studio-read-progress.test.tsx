import type { StudioCurrentApp, StudioView } from "@codefactory/contracts";
import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { ModuleProgress, SiteProgress } from "@/components/studio/read-progress";
import { createMockClient } from "@/lib/api/mock";
import { renderWithClient } from "./utils";

const at = "2026-12-28T10:00:00.000Z";
const scan = (
  module: string,
  status: "scanning" | "done" | "failed",
  progress: { done: number; total: number } | null = null,
) => ({ module, folders: [], status, startedAt: at, error: null, hash: null, progress });

it("keeps the modules in order, and tells one that waits from one being read, one done and one that failed", async () => {
  const view = {
    doc: { updatedAt: at },
    legacy: {
      sourceId: "s1",
      modules: ["billing", "loans", "notes", "users", "docs"],
      scans: [
        scan("billing", "scanning"),
        scan("loans", "scanning", { done: 1, total: 2 }),
        scan("notes", "done"),
        { ...scan("users", "failed"), error: "The agent stopped" },
      ],
      inventory: [{ module: "notes", code: "NOTES", scannedAt: at, features: [], contracts: [] }],
    },
  } as unknown as StudioView;
  renderWithClient(<ModuleProgress projectId="p-storefront" view={view} />, createMockClient());
  const box = within(await screen.findByTestId("studio-module-progress"));
  expect(box.getByRole("status").textContent).toBe(
    "1 of 4 modules read · 1 being read · 1 waiting · 1 failed",
  );
  // One done and half of another, of the four asked for; `docs` was not.
  const bar = box.getByRole("progressbar", { name: "Old app's code read" });
  expect(bar.getAttribute("aria-valuenow")).toBe("38");
  expect(box.getAllByRole("listitem").map((r) => r.dataset.state)).toEqual([
    "waiting",
    "reading",
    "done",
    "failed",
    "unread",
  ]);
  expect(box.getByText("Reading: 1 of 2 parts")).toBeTruthy();
  expect(box.getByText("The agent stopped")).toBeTruthy();
});

it("shows which stage reading a website is at", async () => {
  const app = {
    status: "reading",
    pages: [],
    step: "Reading www.example.org: 20 pages opened, 90 found",
    progress: { done: 20, total: 80 },
  } as unknown as StudioCurrentApp;
  renderWithClient(<SiteProgress app={app} updatedAt={at} />, createMockClient());
  const box = within(await screen.findByTestId("studio-site-progress"));
  const now = box.getAllByRole("listitem").find((s) => s.getAttribute("aria-current") === "step");
  expect(now?.textContent).toBe("Open its pages20 of 80");
  expect(box.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("8");
});
