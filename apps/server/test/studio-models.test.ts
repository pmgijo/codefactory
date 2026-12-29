import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Settings } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { firstModels, JUDGEMENT } from "../src/services/studio/models";

const models = (studioModels = {}) => Settings.parse({ studioModels }).studioModels;

describe("which model runs a Studio step", () => {
  it("uses a stronger model for judgement and the utility model for checking on Auto", () => {
    expect(firstModels("studio.vision", models())).toEqual([
      { provider: "claude", model: "sonnet" },
    ]);
    expect(firstModels("studio.verify", models())).toEqual([]);
  });

  it("follows each choice on its own", () => {
    const chosen = models({
      judgement: { provider: "claude", model: "opus" },
      checking: { provider: "copilot", model: null },
    });
    expect(firstModels("studio.map", chosen)).toEqual([{ provider: "claude", model: "opus" }]);
    expect(firstModels("studio.verify", chosen)).toEqual([{ provider: "copilot", model: null }]);
  });

  it("names only steps that exist, so renaming one can't quietly move it", () => {
    const dir = resolve(import.meta.dirname, "../src/services/studio");
    const code = readdirSync(dir)
      .filter((f) => f !== "models.ts")
      .map((f) => readFileSync(join(dir, f), "utf8"))
      .join("\n");
    const made = ["studio.map.revise", "studio.map.agree"];
    for (const job of JUDGEMENT)
      expect(code.includes(`"${job}"`) || made.includes(job), job).toBe(true);
  });
});
