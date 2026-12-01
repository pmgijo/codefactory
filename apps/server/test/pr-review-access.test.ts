import { describe, expect, it } from "vitest";
import { viewerAccess } from "../src/services/github/pr-review";

/**
 * What a person may do with a pull request from its view: merge only with write access and a merge
 * method the repository allows, and approve or request changes only on someone else's.
 */

const write = { canWrite: true, mergeMethods: ["squash", "rebase"] as ("squash" | "rebase")[] };

describe("what the person looking at a pull request may do", () => {
  it("merges by the methods the repository allows, and reviews someone else's", () => {
    expect(viewerAccess("leon", "ada", write)).toEqual({
      login: "leon",
      canMerge: true,
      mergeMethods: ["squash", "rebase"],
      canReview: true,
      note: null,
    });
  });

  it("can't merge without write access, and says why", () => {
    const read = viewerAccess("leon", "ada", { canWrite: false, mergeMethods: ["squash"] });
    expect(read).toMatchObject({ canMerge: false, canReview: true });
    expect(read.note).toBe("Your GitHub account can't merge in this repository.");
  });

  it("can't approve its own pull request, whatever the case of the login", () => {
    const own = viewerAccess("Leon", "leon", write);
    expect(own).toMatchObject({ canMerge: true, canReview: false });
    expect(own.note).toBe("GitHub doesn't let you approve your own pull request.");
  });

  it("offers no merge when nothing is allowed or the access couldn't be read", () => {
    expect(viewerAccess("leon", "ada", { canWrite: true, mergeMethods: [] }).canMerge).toBe(false);
    const unknown = viewerAccess(null, "ada", null);
    expect(unknown).toMatchObject({ canMerge: false, canReview: true, mergeMethods: [] });
    expect(unknown.note).toBe("CodeFactory couldn't read your access to this repository.");
  });
});
