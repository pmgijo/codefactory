import { describe, expect, it } from "vitest";
import {
  ParsedVision,
  parseProtectedAreas,
  parseVision,
  replaceGoal,
  visionForReading,
} from "../src";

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

describe("what Studio reads of a long vision", () => {
  const background = "Background. ".repeat(1_000);
  const md = [
    "# Vision",
    "",
    "## The product",
    background,
    "## Goals",
    "- A starting-case top-up runs from stage 1 to stage 8",
    "## History",
    background,
    "## Protected areas",
    "- payments",
  ].join("\n");

  it("reads the goals and protected areas whole, and names the background it cut", () => {
    const { text, cut } = visionForReading(md);
    expect(text).toContain("A starting-case top-up runs from stage 1 to stage 8");
    expect(text).toContain("- payments");
    expect(cut).toEqual(["The product", "History"]);
    expect(text.length).toBeLessThan(md.length);
  });

  it("cuts nothing from a short vision", () => {
    expect(visionForReading("# V\n\n## Goals\n- One").cut).toEqual([]);
  });
});
