import type { GithubPrDetails, PrViewerAccess } from "@codefactory/contracts";

/**
 * What the mock's GitHub account (`leon`) may do with each pull request: it merges by any method,
 * except on PR 55 (a repository it can only read, in the demo), and it opened PR 59 itself, which
 * GitHub doesn't let it approve.
 */

export const MOCK_LOGIN = "leon";

export function mockViewer(pr: Pick<GithubPrDetails, "number" | "author">): PrViewerAccess {
  if (pr.number === 55) {
    return {
      login: MOCK_LOGIN,
      canMerge: false,
      mergeMethods: [],
      canReview: true,
      note: "Your GitHub account can't merge in this repository.",
    };
  }
  const own = pr.number === 59 || pr.author === MOCK_LOGIN;
  return {
    login: MOCK_LOGIN,
    canMerge: true,
    mergeMethods: ["squash", "merge", "rebase"],
    canReview: !own,
    note: own ? "GitHub doesn't let you approve your own pull request." : null,
  };
}
