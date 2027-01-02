import { describe, expect, it } from "vitest";
import { z } from "zod";
import { someText, text, upTo } from "../src/services/studio/lenient";
import { parseJsonObject } from "../src/services/studio/prompts";

/** What agents answer is read forgivingly: prose around JSON, long lists and long lines. */
describe("reading agent answers", () => {
  it("finds the JSON object in prose, fences and stray braces", () => {
    expect(parseJsonObject('Sure {not json} here: {"a": 1} done')).toEqual({ a: 1 });
    expect(parseJsonObject('```json\n{"a": 2}\n```')).toEqual({ a: 2 });
    expect(parseJsonObject("no json")).toBeNull();
  });

  it("cuts long lists and lines instead of failing", () => {
    const Critique = z.object({
      line: text(10).default(""),
      points: upTo(someText(5), 2).default([]),
    });
    const parsed = Critique.parse({
      line: "a very long line indeed",
      points: ["one", "", "two", "three"],
    });
    expect(parsed).toEqual({ line: "a very lon", points: ["one", "two"] });
    expect(Critique.parse({})).toEqual({ line: "", points: [] });
  });
});
