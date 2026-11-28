// Maintainer script, run by hand and never during install or build: turns a downloaded copy of
// the static embedding model into the compact files committed under `apps/server/models/`.
//
//   node apps/server/scripts/build-context-model.mjs <dir with the downloaded model> <revision>
//
// <dir> holds `model.safetensors`, `tokenizer.json`, `vocab.txt` and `config.json` of
// `minishlab/potion-base-8M` (MIT). The output is `model.q8` (one float32 scale per row, then the
// rows as int8), `vocab.txt` and `manifest.json` with the SHA-256 a test checks. Nothing is
// fetched at run time: CodeFactory ships these files.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [from, revision] = process.argv.slice(2);
if (!from || !revision) {
  console.error("usage: build-context-model.mjs <model dir> <source revision>");
  process.exit(1);
}
const out = resolve(import.meta.dirname, "../models/potion-base-8m");

const tokenizer = JSON.parse(readFileSync(join(from, "tokenizer.json"), "utf8"));
const config = JSON.parse(readFileSync(join(from, "config.json"), "utf8"));
const vocab = readFileSync(join(from, "vocab.txt"), "utf8").replace(/\n$/, "").split("\n");

// The embedder implements exactly this tokenizer; stop if the model says anything else.
const { normalizer: n, pre_tokenizer: p, model: m } = tokenizer;
const expected =
  n.type === "BertNormalizer" &&
  n.lowercase === true &&
  n.strip_accents === null &&
  p.type === "BertPreTokenizer" &&
  m.type === "WordPiece" &&
  m.continuing_subword_prefix === "##" &&
  m.max_input_chars_per_word === 100 &&
  config.normalize === true;
if (!expected) throw new Error("This model's tokenizer is not the one the embedder implements");
for (const [token, id] of Object.entries(m.vocab)) {
  if (vocab[id] !== token) throw new Error(`vocab.txt line ${id} is not ${token}`);
}

const buf = readFileSync(join(from, "model.safetensors"));
const headerLength = Number(buf.readBigUInt64LE(0));
const header = JSON.parse(buf.subarray(8, 8 + headerLength).toString("utf8")).embeddings;
const [rows, dim] = header.shape;
if (header.dtype !== "F32" || rows !== vocab.length) throw new Error("Unexpected weights layout");
const start = 8 + headerLength + header.data_offsets[0];
const table = new Float32Array(
  buf.buffer.slice(buf.byteOffset + start, buf.byteOffset + start + rows * dim * 4),
);

const scales = new Float32Array(rows);
const q = new Int8Array(rows * dim);
for (let r = 0; r < rows; r++) {
  let max = 0;
  for (let i = 0; i < dim; i++) max = Math.max(max, Math.abs(table[r * dim + i]));
  const scale = max / 127 || 1;
  scales[r] = scale;
  for (let i = 0; i < dim; i++) q[r * dim + i] = Math.round(table[r * dim + i] / scale);
}
const model = Buffer.concat([Buffer.from(scales.buffer), Buffer.from(q.buffer)]);

mkdirSync(out, { recursive: true });
writeFileSync(join(out, "model.q8"), model);
writeFileSync(join(out, "vocab.txt"), `${vocab.join("\n")}\n`);
writeFileSync(
  join(out, "manifest.json"),
  `${JSON.stringify(
    {
      name: "potion-base-8M",
      source: "https://huggingface.co/minishlab/potion-base-8M",
      revision,
      license: "MIT",
      rows,
      dim,
      format: "model.q8: rows float32 scales (little endian), then rows x dim int8",
      sha256: createHash("sha256").update(model).digest("hex"),
    },
    null,
    2,
  )}\n`,
);
console.log(`wrote ${out}: ${rows} x ${dim}, ${model.length} bytes`);
