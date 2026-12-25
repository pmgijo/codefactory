import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultSettings, type Settings } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { projectGlossary, projectPrompt } from "../src/services/voice/local/project-words";
import { VoiceService } from "../src/services/voice/voice-service";
import { removeTree } from "./support/remove-tree";

describe("Selfvoice's project words", () => {
  it("names the project, its dependencies and scripts as spoken, then coding terms", () => {
    const text = projectGlossary("Lending Offer", {
      dependencies: { "drizzle-orm": "1", "@tanstack/react-query": "5" },
      devDependencies: { vitest: "5" },
      scripts: { typecheck: "tsc", "db:generate": "drizzle-kit" },
    });
    expect(text).toMatch(/^Glossary: Lending Offer, drizzle orm, react query, vitest, /);
    expect(text).toContain("db generate");
    expect(text).toContain("TypeScript");
    expect(text.endsWith(".")).toBe(true);
    expect(text.length).toBeLessThanOrEqual(601);
  });

  it("keeps to the prompt's size however many dependencies there are", () => {
    const many = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`package-${i}`, "1"]));
    expect(projectGlossary("Big", { dependencies: many }).length).toBeLessThanOrEqual(601);
  });

  it("ignores a broken or missing package.json", () => {
    expect(projectGlossary("Plain", "not json")).toMatch(/^Glossary: Plain, TypeScript,/);
    expect(projectPrompt({ name: "Nowhere", path: join(tmpdir(), "no-such-folder-cf") })).toMatch(
      /^Glossary: Nowhere, /,
    );
  });
});

describe("dictation with project words", () => {
  let dir: string;
  let settings: Settings;
  let prompts: Array<string | undefined>;
  let voice: VoiceService;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "codefactory-words-"));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: { hono: "4" } }));
    settings = defaultSettings();
    const dictation = { ...settings.voice.dictation, engine: "local" as const };
    settings = { ...settings, voice: { ...settings.voice, dictation } };
    prompts = [];
    const local = {
      transcribe: async (_audio: Uint8Array, opts: { prompt?: string }) => {
        prompts.push(opts.prompt);
        return { text: "ok", language: "en", engine: "local" as const };
      },
    };
    voice = new VoiceService({
      secrets: {} as never,
      settings: { get: () => settings } as never,
      local: local as never,
      projectWords: ({ projectId }) =>
        projectId === "p1" ? projectPrompt({ name: "Factory", path: dir }) : undefined,
    });
  });

  afterEach(async () => {
    await removeTree(dir);
  });

  const audio = { bytes: new Uint8Array([1, 2, 3]), mediaType: "audio/wav", fileName: "a.wav" };

  it("gives Selfvoice the project's words, and nothing when off or without a project", async () => {
    await voice.transcribe(audio, { projectId: "p1" });
    expect(prompts[0]).toMatch(/^Glossary: Factory, hono, /);
    await voice.transcribe(audio, {});
    expect(prompts[1]).toBeUndefined();
    settings = {
      ...settings,
      voice: { ...settings.voice, dictation: { ...settings.voice.dictation, projectWords: false } },
    };
    await voice.transcribe(audio, { projectId: "p1" });
    expect(prompts[2]).toBeUndefined();
  });
});
