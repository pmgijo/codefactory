import { describe, expect, it } from "vitest";
import { GithubPrDetails, SubmitPrReviewRequest } from "../src";

/** A person's review of a pull request, and what the view may offer them. */

describe("a pull request review", () => {
  it("approves without a word, but needs one to request changes or comment", () => {
    expect(SubmitPrReviewRequest.parse({ event: "approve" })).toEqual({
      event: "approve",
      body: "",
    });
    expect(SubmitPrReviewRequest.safeParse({ event: "request_changes", body: "  " }).success).toBe(
      false,
    );
    expect(SubmitPrReviewRequest.parse({ event: "comment", body: " Looks good " })).toEqual({
      event: "comment",
      body: "Looks good",
    });
  });

  it("reads pull request details from a server without the viewer's access", () => {
    expect(GithubPrDetails.shape.viewer.safeParse(undefined).success).toBe(true);
  });
});
