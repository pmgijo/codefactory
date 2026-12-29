import { describe, expect, it } from "vitest";
import { ParsedVision, parseProtectedAreas, parseVision, replaceGoal } from "../src";

describe("vision parsing (§10.1)", () => {
  it("reads sections and splits protected areas into globs and topics", () => {
    const parsed = parseVision(
      [
        "# Vision",
        "## Goals",
        "- Fast checkout",
        "## Target users",
        "- Small shops",
        "## Protected areas",
        "- `**/auth/**`",
        "- payments",
        "- LICENSE",
        "## Something else",
        "- ignored",
      ].join("\n"),
    );
    expect(ParsedVision.parse(parsed)).toEqual(parsed);
    expect(parsed.goals).toEqual(["Fast checkout"]);
    expect(parsed.users).toEqual(["Small shops"]);
    expect(parsed.protectedAreas.topics).toEqual(["payments"]);
    expect(parsed.protectedAreas.globs).toContain("**/auth/**");
    expect(parsed.protectedAreas.globs).toContain("**/billing/**");
    expect(parsed.protectedAreas.globs).toContain("LICENSE");
  });

  it("treats path-like bullets as globs", () => {
    expect(parseProtectedAreas(["src/secrets/* — keys", "Data migrations"])).toEqual({
      globs: ["src/secrets/*", "**/migrations/**", "**/*migration*.*"],
      topics: ["data migrations"],
    });
  });
});

describe("replacing a goal", () => {
  const file = [
    "# Vision",
    "## Goals",
    "- Everyone stays informed.",
    "  That is, by email.",
    "- Books can be borrowed",
    "",
    "## Principles",
    "- Books can be borrowed",
  ].join("\n");

  it("puts clearer goals where the old one was, wrapped lines and all", () => {
    const next = replaceGoal(file, "Everyone stays informed.", ["A email", "B email"]);
    expect(parseVision(next).goals).toEqual(["A email", "B email", "Books can be borrowed"]);
    expect(next).not.toContain("That is, by email");
  });

  it("only touches the Goals section, and nothing when the goal isn't there", () => {
    const next = replaceGoal(file, "Books can be borrowed", ["A student can borrow a book"]);
    expect(parseVision(next).principles).toEqual(["Books can be borrowed"]);
    expect(replaceGoal(file, "Something else", ["x"])).toBe(file);
  });
});
