import type { SelfvoiceStatus } from "@codefactory/contracts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SelfvoiceRows } from "@/components/settings/sections-voice-selfvoice";
import { selfvoiceStatusText } from "@/components/settings/selfvoice";
import { SelfvoiceTest } from "@/components/settings/selfvoice-test";
import { createMockClient } from "@/lib/api/mock";
import { createCloudStt } from "@/lib/voice/cloud-stt";
import { renderWithClient } from "./utils";

// No microphone or audio decoder in jsdom: the clip, its WAV conversion and the live
// microphone are stand-ins. The live microphone is fed by the test.
const liveMic = vi.hoisted(() => ({
  feed: (_samples: Float32Array, _rate: number) => {},
}));
vi.mock("@/lib/voice/recorder", () => ({
  recordClip: vi.fn(async () => new Blob(["webm"], { type: "audio/webm" })),
}));
vi.mock("@/lib/voice/mic-capture", () => ({
  canCapture: () => true,
  startMicCapture: vi.fn(async (onSamples: (samples: Float32Array, rate: number) => void) => {
    liveMic.feed = onSamples;
    return { stop: () => {} };
  }),
}));
vi.mock("@/lib/voice/wav", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/voice/wav")>()),
  toSelfvoiceWav: vi.fn(async () => new Blob(["RIFF"], { type: "audio/wav" })),
}));

/** One second of a tone (speech) then a second of silence, at 16 kHz. */
const spokenPhrase = () =>
  Float32Array.from({ length: 32_000 }, (_, i) =>
    i < 16_000 ? 0.3 * Math.sin((2 * Math.PI * 220 * i) / 16_000) : 0,
  );

const status = (over: Partial<SelfvoiceStatus> = {}): SelfvoiceStatus => ({
  supported: true,
  platform: "linux-x64",
  unsupportedReason: null,
  version: "1.1.3",
  language: "English",
  modelBytes: 32_166_155,
  loaded: false,
  ...over,
});

describe("Selfvoice settings", () => {
  it("describes whether Selfvoice is ready", () => {
    expect(selfvoiceStatusText(status())).toBe("Ready · English · 30.7 MB, built in");
    expect(
      selfvoiceStatusText(status({ supported: false, unsupportedReason: "No runtime here" })),
    ).toBe("No runtime here");
    expect(selfvoiceStatusText(status({ supported: false }))).toBe("Not available on this machine");
  });

  it("shows Selfvoice as ready with nothing to download, and enables Test", async () => {
    const client = createMockClient();
    renderWithClient(<SelfvoiceRows />, client);
    expect((await screen.findByTestId("selfvoice-status")).textContent).toMatch(/^Ready/);
    expect(screen.queryByRole("button", { name: /Download/ })).toBeNull();
    await waitFor(() =>
      expect((screen.getByRole("button", { name: /Test/ }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
  });

  it("keeps Test off and says why when Selfvoice can't run here", async () => {
    const client = createMockClient();
    vi.spyOn(client.voice, "selfvoiceStatus").mockResolvedValue(
      status({ supported: false, unsupportedReason: "No Selfvoice runtime for plan9-x64" }),
    );
    renderWithClient(<SelfvoiceRows />, client);
    expect((await screen.findByTestId("selfvoice-status")).textContent).toMatch(/plan9-x64/);
    expect((screen.getByRole("button", { name: /Test/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("records a clip, transcribes it locally and shows the timing", async () => {
    const client = createMockClient();
    const stt = vi.spyOn(client.voice, "stt");
    renderWithClient(<SelfvoiceTest language="en-GB" />, client);
    fireEvent.click(screen.getByRole("button", { name: /Test/ }));
    expect(await screen.findByText("“Run the checkout tests again”")).toBeTruthy();
    expect(screen.getByText(/Transcribed in 0.64 s · .* round trip/)).toBeTruthy();
    await waitFor(() => expect(stt).toHaveBeenCalledTimes(1));
    const [audio, query] = stt.mock.calls[0] ?? [];
    expect((audio as Blob).type).toBe("audio/wav");
    expect(query).toEqual({ engine: "local", language: "en" });
  });

  it("dictates through Selfvoice: the recording goes as one 16 kHz WAV when dictation stops", async () => {
    const client = createMockClient();
    const stt = vi.spyOn(client.voice, "stt");
    const engine = createCloudStt(client, "local");
    expect(engine.supported).toBe(true);
    expect(engine.live).toBe("segments");
    const onText = vi.fn();
    const onEnd = vi.fn();
    const onError = vi.fn();
    engine.start({ language: "en-US", onText, onEnd, onError });
    liveMic.feed(spokenPhrase(), 16_000);
    // A pause doesn't send anything: each clip costs Selfvoice a full pass.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(stt).not.toHaveBeenCalled();
    engine.stop();
    await waitFor(() => expect(onEnd).toHaveBeenCalledTimes(1));
    expect(stt).toHaveBeenCalledTimes(1);
    const [audio, query] = stt.mock.calls[0] ?? [];
    expect((audio as Blob).type).toBe("audio/wav");
    expect(query).toEqual({ engine: "local", language: "en" });
    expect(onText).toHaveBeenLastCalledWith({ final: "Run the checkout tests again", draft: "" });
    expect(onError).not.toHaveBeenCalled();
  });

  it("shows why a test failed", async () => {
    const client = createMockClient();
    vi.spyOn(client.voice, "stt").mockRejectedValueOnce(
      new Error("Selfvoice speech model is missing or damaged in this installation."),
    );
    renderWithClient(<SelfvoiceTest language={null} />, client);
    fireEvent.click(screen.getByRole("button", { name: /Test/ }));
    expect(await screen.findByText(/missing or damaged/)).toBeTruthy();
  });
});
