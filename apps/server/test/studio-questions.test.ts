import { StudioDecision, StudioDispute } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { Asked, mergeAnswers, sortQuestions } from "../src/services/studio/questions";

describe("who answers an open question", () => {
  const asked = Asked.parse([
    {
      title: "Who may download members' phone numbers?",
      risk: "access",
      positions: [
        { who: "policy", says: "Any staff member" },
        { who: "lead", says: "Church admins only", recommended: true },
      ],
    },
    { title: "Which page size?", risk: "layout", positions: [{ who: "lead", says: "50 rows" }] },
    {
      title: "Add search?",
      positions: [
        { who: "users", says: "No" },
        { who: "lead", says: "Yes" },
      ],
    },
  ]);
  const { ask, answered } = sortQuestions(asked);

  it("asks the person only what names a risk, with the recommended answer first", () => {
    expect(ask).toHaveLength(1);
    expect(ask[0]?.positions.map((p) => [p.says, p.recommended])).toEqual([
      ["Church admins only", true],
      ["Any staff member", false],
    ]);
    expect(StudioDispute.parse(ask[0])).toEqual(ask[0]);
  });

  it("has the panel answer the rest, on record", () => {
    expect(answered.map((a) => [a.question, a.answer])).toEqual([
      ["Which page size?", "50 rows"],
      ["Add search?", "Yes"],
    ]);
    const answers = mergeAnswers([{ question: "add search?", answer: "No", why: "" }], answered);
    expect(answers.map((a) => a.answer)).toEqual(["Yes", "50 rows"]);
    expect(StudioDecision.parse({ answers }).answers).toEqual(answers);
    // Decisions stored before answers were kept still read.
    expect(StudioDecision.parse({ agreed: "Fine" }).answers).toEqual([]);
  });
});
