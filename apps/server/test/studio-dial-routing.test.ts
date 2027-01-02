import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Project, StudioDoc } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import type { StudioStore } from "../src/services/studio/store";
import { StudioService } from "../src/services/studio/studio-service";

const at = "2027-01-02T00:00:00.000Z";

function setup(models?: unknown) {
  const dir = mkdtempSync(join(tmpdir(), "cf-dials-"));
  let saved = StudioDoc.parse({ projectId: "p1", createdAt: at, updatedAt: at });
  const asked: { job: string; opts: Record<string, unknown> }[] = [];
  const studio = new StudioService({
    store: new Proxy(
      {
        find: () => saved,
        save: (d: StudioDoc) => {
          saved = d;
          return d;
        },
        answer: () => undefined,
      } as Record<string, unknown>,
      { get: (t, k: string) => t[k] ?? (() => 0) },
    ) as unknown as StudioStore,
    project: () =>
      ({ id: "p1", kind: "local", path: dir, visionPath: "VISION.md" }) as unknown as Project,
    complete: async (job: string, _s: string, _p: string, opts: Record<string, unknown>) => {
      asked.push({ job, opts });
      return "{}";
    },
    models: () => models,
    enabled: () => true,
  } as never);
  return { studio, asked };
}

describe("where a Studio call goes", () => {
  it("is unchanged for the code read while its dial doesn't spread (the utility model, as before)", async () => {
    const { studio, asked } = setup();
    const reading = studio.dials.start("p1", "readNew");
    await studio.complete("p1", "studio.codebase", "s", "p");
    reading.end();
    expect(asked[0]?.opts.first).toEqual([]);
    expect(asked[0]?.opts.only).toBeUndefined();
  });

  it("is unchanged for a compare call when no compare is running", async () => {
    const { studio, asked } = setup();
    await studio.complete("p1", "studio.parity", "s", "p");
    expect(asked[0]?.opts.first).toEqual([]);
    expect(asked[0]?.opts.only).toBeUndefined();
  });

  it("is spread over both providers while the compare runs, on Haiku for checking", async () => {
    const { studio, asked } = setup();
    const compare = studio.dials.start("p1", "compare");
    await Promise.all([
      studio.complete("p1", "studio.parity", "s", "p"),
      studio.complete("p1", "studio.parity", "s", "p"),
    ]);
    compare.end();
    const firsts = asked.map((a) => (a.opts.first as { provider: string; model: string }[])[0]);
    expect(firsts.map((f) => f?.provider).sort()).toEqual(["claude", "copilot"]);
    expect(firsts.find((f) => f?.provider === "copilot")?.model).toBe("claude-haiku-4.5");
    expect(asked[0]?.opts.only).toEqual(["claude", "copilot"]);
  });
});
