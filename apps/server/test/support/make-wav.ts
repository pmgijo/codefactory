/** A WAV file of a quiet tone, for tests that send audio to Selfvoice. */
export function makeWav(
  opts: { seconds?: number; rate?: number; channels?: number; bits?: number } = {},
): Buffer {
  const { seconds = 1, rate = 16_000, channels = 1, bits = 16 } = opts;
  const frames = Math.round(seconds * rate);
  const bytesPerSample = bits / 8;
  const data = Buffer.alloc(frames * channels * bytesPerSample);
  if (bits === 16) {
    for (let i = 0; i < frames * channels; i++) {
      data.writeInt16LE(Math.round(Math.sin(i / 8) * 3000), i * 2);
    }
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * channels * bytesPerSample, 28);
  header.writeUInt16LE(channels * bytesPerSample, 32);
  header.writeUInt16LE(bits, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
