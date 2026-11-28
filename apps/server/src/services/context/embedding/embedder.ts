import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Static text embeddings (§12.7): each word piece has one stored vector, and a text is the mean
 * of its pieces' vectors, scaled to unit length. There is no network to run, so it is a table
 * lookup and a sum, deterministic and fast enough to run as someone types. The model is
 * potion-base-8M, shipped with CodeFactory as `models/potion-base-8m` (8-bit rows, see
 * `scripts/build-context-model.mjs`); nothing is downloaded.
 */
export interface Embedder {
  readonly dim: number;
  /** A unit vector, or all zeros for text with no known word piece. */
  embed(text: string): Float32Array;
}

/** What the model's tokenizer does, checked against its `tokenizer.json` by the build script. */
const UNKNOWN = "[UNK]";
const CONTINUING = "##";
const MAX_CHARS_PER_WORD = 100;
/** Longer texts are cut here: the mean of more pieces says no more about the work. */
const MAX_PIECES = 512;

const isPunctuation = (ch: string): boolean => {
  const cp = ch.codePointAt(0) ?? 0;
  const ascii = (cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64);
  return ascii || (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126) || /^\p{P}$/u.test(ch);
};

const isChinese = (cp: number): boolean =>
  (cp >= 0x4e00 && cp <= 0x9fff) ||
  (cp >= 0x3400 && cp <= 0x4dbf) ||
  (cp >= 0x20000 && cp <= 0x2a6df) ||
  (cp >= 0x2a700 && cp <= 0x2ceaf) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0x2f800 && cp <= 0x2fa1f);

/** Drops control characters, turns whitespace into spaces, isolates CJK, lowercases, strips accents. */
function normalize(text: string): string {
  let out = "";
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    const whitespace = /\s/u.test(ch);
    if (cp === 0 || cp === 0xfffd || (!whitespace && /^[\p{Cc}\p{Cf}]$/u.test(ch))) continue;
    out += isChinese(cp) ? ` ${ch} ` : whitespace ? " " : ch;
  }
  return out
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "");
}

/** Words split at whitespace, with each punctuation mark a word of its own. */
function splitWords(text: string): string[] {
  const words: string[] = [];
  for (const chunk of text.split(/\s+/u)) {
    let current = "";
    for (const ch of chunk) {
      if (!isPunctuation(ch)) {
        current += ch;
        continue;
      }
      if (current) words.push(current);
      words.push(ch);
      current = "";
    }
    if (current) words.push(current);
  }
  return words;
}

/** Reads `model.q8` (a float32 scale per row, then the rows as int8) and `vocab.txt`. */
export function loadEmbedder(dir: string, rows: number, dim: number): Embedder {
  const vocab = new Map<string, number>();
  readFileSync(join(dir, "vocab.txt"), "utf8")
    .replace(/\n$/, "")
    .split("\n")
    .forEach((piece, id) => {
      vocab.set(piece, id);
    });
  const file = readFileSync(join(dir, "model.q8"));
  if (vocab.size !== rows || file.length !== rows * 4 + rows * dim) {
    throw new Error(`The context model in ${dir} does not match its manifest`);
  }
  const scales = new Float32Array(file.buffer.slice(file.byteOffset, file.byteOffset + rows * 4));
  const table = new Int8Array(
    file.buffer.slice(file.byteOffset + rows * 4, file.byteOffset + rows * 4 + rows * dim),
  );
  const unknown = vocab.get(UNKNOWN);

  /** The pieces of one word, longest first; null when some part isn't in the vocabulary. */
  const pieces = (word: string): number[] | null => {
    const chars = [...word];
    if (chars.length > MAX_CHARS_PER_WORD) return null;
    const ids: number[] = [];
    let from = 0;
    while (from < chars.length) {
      let to = chars.length;
      let id: number | undefined;
      while (from < to) {
        id = vocab.get((from > 0 ? CONTINUING : "") + chars.slice(from, to).join(""));
        if (id !== undefined) break;
        to--;
      }
      if (id === undefined) return null;
      ids.push(id);
      from = to;
    }
    return ids;
  };

  return {
    dim,
    embed(text) {
      const ids: number[] = [];
      for (const word of splitWords(normalize(text))) {
        const found = pieces(word);
        // A word with no known piece is one unknown token, which the model doesn't average in.
        if (found) ids.push(...found);
        if (ids.length >= MAX_PIECES) break;
      }
      const used = ids.filter((id) => id !== unknown).slice(0, MAX_PIECES);
      const out = new Float32Array(dim);
      if (used.length === 0) return out;
      for (const id of used) {
        const scale = scales[id] as number;
        const base = id * dim;
        for (let i = 0; i < dim; i++)
          out[i] = (out[i] as number) + (table[base + i] as number) * scale;
      }
      let sum = 0;
      for (let i = 0; i < dim; i++) sum += (out[i] as number) ** 2;
      if (sum === 0) return out;
      const unit = 1 / Math.sqrt(sum);
      for (let i = 0; i < dim; i++) out[i] = (out[i] as number) * unit;
      return out;
    },
  };
}

/** Cosine similarity of two unit vectors (or 0 when either is all zeros). */
export function similarity(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] as number) * (b[i] as number);
  return sum;
}
