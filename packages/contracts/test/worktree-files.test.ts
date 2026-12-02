import { describe, expect, it } from "vitest";
import {
  DEFAULT_WORKTREE_FILES,
  matchesGlob,
  Project,
  UpdateProjectRequest,
  WorktreeFilePatterns,
} from "../src";

describe("files to copy into new worktrees", () => {
  it("the default finds .env.local at the root and in every app", () => {
    const hit = (path: string) => DEFAULT_WORKTREE_FILES.some((p) => matchesGlob(path, p));
    expect(hit(".env.local")).toBe(true);
    expect(hit("apps/customer-api/.env.local")).toBe(true);
    expect(hit("apps\\offer-web\\.env.development.local")).toBe(true);
    expect(hit(".env")).toBe(true);
    expect(hit("apps/api/.env.example")).toBe(false);
    expect(hit("apps/api/src/env.ts")).toBe(false);
    expect(matchesGlob("apps/api/.env.local", "apps/*/.env.local")).toBe(true);
    expect(matchesGlob(".env.local", "apps/*/.env.local")).toBe(false);
  });

  it("refuses patterns that leave the repository", () => {
    expect(WorktreeFilePatterns.safeParse(["apps/*/.env.local"]).success).toBe(true);
    expect(WorktreeFilePatterns.safeParse(["../secrets/.env"]).success).toBe(false);
    expect(WorktreeFilePatterns.safeParse(["apps/../../x"]).success).toBe(false);
    expect(WorktreeFilePatterns.safeParse(["/etc/passwd"]).success).toBe(false);
    expect(WorktreeFilePatterns.safeParse(["C:\\Users\\me\\.env"]).success).toBe(false);
  });

  it("round-trips on a project and in a project update", () => {
    const base = {
      id: "p1",
      name: "Lending",
      slug: "lending",
      kind: "local",
      path: "C:\\github\\lending",
      defaultBranch: "main",
      defaultProvider: null,
      autonomy: null,
      timezone: null,
      pinned: false,
      sortOrder: 0,
      createdAt: "2026-12-03T10:00:00.000Z",
      updatedAt: "2026-12-03T10:00:00.000Z",
      archivedAt: null,
    };
    const withFiles = Project.safeParse({ ...base, worktreeFiles: [".env.local"] });
    expect(withFiles.success && withFiles.data.worktreeFiles).toEqual([".env.local"]);
    const without = Project.safeParse(base);
    expect(without.success && without.data.worktreeFiles).toBeUndefined();
    expect(UpdateProjectRequest.parse({ worktreeFiles: null })).toEqual({ worktreeFiles: null });
    expect(UpdateProjectRequest.safeParse({ worktreeFiles: [".."] }).success).toBe(false);
  });
});
