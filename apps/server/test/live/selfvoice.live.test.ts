/**
 * Real Selfvoice test (no account, no network, no cost). Run with
 *   CODEFACTORY_REAL_SELFVOICE=1 pnpm --filter @codefactory/server exec vitest run test/live/selfvoice.live.test.ts
 * It loads the bundled runtime for this platform and the bundled English model from
 * `apps/server/voice/`, and transcribes `fixtures/selfvoice-hello.wav`, a 4.7 s clip generated
 * with a speech synthesizer that says "Please run the checkout tests again and open a pull
 * request."
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { SelfvoiceService } from "../../src/services/voice/local/selfvoice-service";

const REAL = process.env.CODEFACTORY_REAL_SELFVOICE === "1";

describe.skipIf(!REAL)("real Selfvoice", () => {
  const svc = new SelfvoiceService({ log: (m) => console.log(m) });

  afterAll(async () => {
    await svc.unload();
  });

  it("is ready from the bundled files and transcribes a short clip", async () => {
    const status = svc.status();
    expect(status.unsupportedReason).toBeNull();
    expect(status.supported).toBe(true);

    const wav = readFileSync(join(import.meta.dirname, "..", "fixtures", "selfvoice-hello.wav"));
    const first = performance.now();
    const cold = await svc.transcribe(wav);
    const coldMs = Math.round(performance.now() - first);
    const warm = await svc.transcribe(wav);
    console.log(
      `cold (load + transcribe): ${coldMs} ms; warm transcribe: ${warm.elapsedMs} ms; ` +
        `text: ${JSON.stringify(warm.text)}`,
    );
    expect(cold.text.toLowerCase()).toContain("checkout");
    // The fixture is synthesized speech, and the small model may hear "pull" as "pool".
    expect(warm.text.toLowerCase()).toMatch(/open a \w+ request/);
  }, 600_000);
});
