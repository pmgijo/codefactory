import { describe, expect, it } from "vitest";
import {
  chooseImageEngine,
  createImageEngineRegistry,
  ImageEngineRegistry,
} from "../../src/image/registry";
import type { ImageEngine, ImageEngineAvailability, ImageEngineId } from "../../src/image/types";

function engine(id: ImageEngineId, available: boolean, requiresApiKey = true) {
  let detects = 0;
  const e: ImageEngine & { detects: () => number } = {
    id,
    label: id,
    defaultModel: "",
    capabilities: { referenceImages: true, exactSize: false, requiresApiKey },
    detect: async () => {
      detects++;
      return available ? { available } : { available, reason: `${id} off` };
    },
    generate: async () => ({ files: [], engine: id, model: "" }),
    detects: () => detects,
  };
  return e;
}

const avail = (entries: [ImageEngineId, boolean][]) =>
  new Map<ImageEngineId, ImageEngineAvailability>(entries.map(([id, a]) => [id, { available: a }]));

describe("chooseImageEngine", () => {
  const engines = [engine("gemini", true), engine("openai", true)];

  it("auto takes the first available engine in registration order", () => {
    const all = avail([
      ["gemini", true],
      ["openai", true],
    ]);
    expect(chooseImageEngine("auto", engines, all)).toMatchObject({ engine: { id: "gemini" } });
    const noGemini = avail([
      ["gemini", false],
      ["openai", true],
    ]);
    expect(chooseImageEngine("auto", engines, noGemini)).toMatchObject({
      engine: { id: "openai" },
    });
    // A keyless engine registered later still wins over key engines.
    const keyless = [engine("gemini", true), engine("openai", true, false)];
    expect(chooseImageEngine("auto", keyless, all)).toMatchObject({ engine: { id: "openai" } });
  });

  it("explicit choices are never swapped for another engine", () => {
    const res = chooseImageEngine(
      "gemini",
      engines,
      avail([
        ["gemini", false],
        ["openai", true],
      ]),
    );
    expect(res).toMatchObject({ engine: null });
    expect(chooseImageEngine("openai", engines, avail([["openai", true]]))).toMatchObject({
      engine: { id: "openai" },
    });
  });

  it("none and nothing available hide the tool with a reason", () => {
    expect(chooseImageEngine("none", engines, new Map())).toMatchObject({
      engine: null,
      reason: expect.stringContaining("turned off"),
    });
    const res = chooseImageEngine("auto", engines, new Map());
    expect(res.engine).toBeNull();
    if (!res.engine) expect(res.reason).toMatch(/No image engine is available/);
  });
});

describe("ImageEngineRegistry", () => {
  it("only detects the engines it needs", async () => {
    const gemini = engine("gemini", false);
    const openai = engine("openai", true);
    const registry = new ImageEngineRegistry([gemini, openai]);
    expect((await registry.pickDefault({ engine: "auto" })).engine?.id).toBe("openai");
    expect(gemini.detects() + openai.detects()).toBe(2);
    expect((await registry.pickDefault({ engine: "openai" })).engine?.id).toBe("openai");
    expect(gemini.detects()).toBe(1);
    expect((await registry.pickDefault({ engine: "none" })).engine).toBeNull();
    expect(gemini.detects()).toBe(1);
    expect([...(await registry.detectAll()).keys()]).toEqual(["gemini", "openai"]);
    expect(registry.get("openai")).toBe(openai);
  });

  it("rejects duplicates and builds the default set", () => {
    expect(() => new ImageEngineRegistry([engine("gemini", true), engine("gemini", true)])).toThrow(
      /Duplicate/,
    );
    expect(
      createImageEngineRegistry()
        .list()
        .map((e) => e.id),
    ).toEqual(["gemini", "openai"]);
  });
});
