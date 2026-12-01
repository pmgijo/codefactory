import { Interview } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { parseModelReading, replyPrompt } from "../src/services/factory/interview-replies";
import { spotCheckReason } from "../src/services/factory/spot-checks";
import { pullRequestBody } from "../src/services/github/pull-requests";

/** Clarify's pure pieces on the server (§10.1): the model's reading, the PR body, spot-checks. */

const at = "2026-11-30T10:00:00.000Z";
const interview = Interview.parse({
  state: "closed",
  checklist: [],
  askedAt: at,
  questions: [
    {
      id: "q1",
      topic: "surface",
      text: "Which columns?",
      options: ["Table columns", "Every field"],
      blocking: true,
      suggestion: { answer: "Table columns", option: 0, source: { kind: "none" } },
      answer: { text: "Table columns", option: 0, by: "assumption", via: "auto", at },
    },
    {
      id: "q2",
      topic: "edges",
      text: "Empty list?",
      blocking: false,
      suggestion: { answer: "Header only", source: { kind: "none" } },
    },
  ],
});

describe("the utility model's reading of a loose reply", () => {
  it("takes options by letter and typed answers, and drops what doesn't fit", () => {
    const qs = interview.questions;
    expect(
      parseModelReading(
        'Sure: {"answers":[{"question":1,"option":"b"},{"question":2,"text":" a header "},{"question":7,"text":"x"}]}',
        qs,
      ),
    ).toEqual([
      { questionId: "q1", option: 1, text: "Every field" },
      { questionId: "q2", option: null, text: "a header" },
    ]);
    // An option the question doesn't have, with no text, answers nothing.
    expect(parseModelReading('{"answers":[{"question":2,"option":"A"}]}', qs)).toEqual([]);
    expect(parseModelReading("no json", qs)).toBeNull();
    expect(parseModelReading('{"answers":"B"}', qs)).toBeNull();
    expect(parseModelReading(null, qs)).toBeNull();
  });

  it("puts the reply after the questions, inside its own tags", () => {
    const prompt = replyPrompt(interview.questions, "Every field");
    expect(prompt).toBe(
      [
        "<questions>",
        "1. Which columns?\n   A. Table columns\n   B. Every field",
        "2. Empty list?",
        "</questions>",
        "<reply>",
        "Every field",
        "</reply>",
      ].join("\n"),
    );
  });
});

describe("the server's sections in a pull request", () => {
  it("adds them after the agent's text and before the issue link", () => {
    const body = pullRequestBody("Adds export", 4, { id: "s1", title: null } as never, [
      "## Assumptions\n\n- x",
    ]);
    expect(body.indexOf("## Assumptions")).toBeGreaterThan(body.indexOf("Adds export"));
    expect(body.indexOf("Fixes #4")).toBeGreaterThan(body.indexOf("## Assumptions"));
  });
});

describe("a merge built on an assumption", () => {
  it("is always set aside for a spot-check while spot-checks are on", () => {
    const item = {
      id: "i1",
      source: "issue" as const,
      trust: "trusted" as const,
      largeChange: null,
    };
    expect(spotCheckReason({ ...item, interview }, 1, true)).toBe("assumption");
    // Whoever merged it.
    expect(spotCheckReason({ ...item, interview }, 1, false)).toBe("assumption");
    expect(spotCheckReason({ ...item, interview: null }, 1, false)).toBeNull();
    // A share of 0 turns spot-checks off, as for the other always-included reasons.
    expect(spotCheckReason({ ...item, interview }, 0, true)).toBeNull();
  });
});
