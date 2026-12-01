import { describe, expect, it } from "vitest";
import { reportedLoaded } from "../src/claude/loaded-report";

describe("what a Claude session reported loading", () => {
  it("takes skills, subagents and plugins from system/init", () => {
    expect(
      reportedLoaded({
        type: "system",
        subtype: "init",
        skills: ["deploy", "docs:review", ""],
        agents: ["general-purpose", "tester"],
        plugins: [{ name: "docs", path: "/p/docs" }, { path: "/no-name" }, { name: "bare" }],
      }),
    ).toEqual({
      skills: ["deploy", "docs:review"],
      subagents: ["general-purpose", "tester"],
      plugins: [
        { name: "docs", path: "/p/docs" },
        { name: "bare", path: "" },
      ],
    });
  });

  it("is null for an init that reports none of them (an older CLI)", () => {
    expect(reportedLoaded({ type: "system", subtype: "init", model: "x" })).toBeNull();
  });
});
