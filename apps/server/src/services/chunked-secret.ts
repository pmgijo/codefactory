import { randomUUID } from "node:crypto";
import type { SecretStore, StoredSecretKey } from "./secrets";

/**
 * A credential CodeFactory keeps itself in the OS keychain (a sign-in's tokens), split into
 * chunks: Windows limits one entry's size, and OAuth tokens outgrow it. The entry named `key`
 * holds a manifest pointing at `<key>.chunk.<id>.<n>` entries.
 */
export type ChunkedSecretKey = "jira.oauth" | "teams.oauth" | "teams.web";

const CHUNK_SIZE = 1200;
const MAX_CHUNKS = 1000;

interface Manifest {
  id: string;
  count: number;
}

function manifest(value: string | null, prefix: string, label: string): Manifest | null {
  if (!value?.startsWith(prefix)) return null;
  const parsed: unknown = JSON.parse(value.slice(prefix.length));
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !("id" in parsed) ||
    typeof parsed.id !== "string" ||
    !/^[0-9a-f-]{36}$/.test(parsed.id) ||
    !("count" in parsed) ||
    typeof parsed.count !== "number" ||
    !Number.isInteger(parsed.count) ||
    parsed.count < 1 ||
    parsed.count > MAX_CHUNKS
  ) {
    throw new Error(`Invalid ${label} credential metadata in the keychain`);
  }
  return { id: parsed.id, count: parsed.count };
}

function chunkKey(key: ChunkedSecretKey, id: string, index: number): StoredSecretKey {
  return `${key}.chunk.${id}.${index}`;
}

/** Reading and writing one chunked credential; `label` names it in errors ("Jira"). */
export function chunkedSecret(key: ChunkedSecretKey, label: string) {
  const prefix = `codefactory-${key.split(".")[0]}-chunks:`;
  const parse = (value: string | null) => manifest(value, prefix, label);
  const removeChunks = async (store: SecretStore, entry: Manifest | null) => {
    if (!entry) return;
    for (let i = 0; i < entry.count; i++) await store.delete(chunkKey(key, entry.id, i));
  };

  /** Reassemble the credential, including the legacy single-entry format. */
  const read = async (store: SecretStore): Promise<string | null> => {
    const raw = await store.get(key);
    const entry = parse(raw);
    if (!entry) return raw;
    const chunks: string[] = [];
    for (let i = 0; i < entry.count; i++) {
      const chunk = await store.get(chunkKey(key, entry.id, i));
      if (chunk === null) throw new Error(`${label} credential is incomplete in the keychain`);
      chunks.push(chunk);
    }
    return Buffer.from(chunks.join(""), "base64").toString("utf8");
  };

  /**
   * Write new chunks before publishing their manifest, so a failed write preserves the old
   * credential. Values are base64 to keep each entry within Windows' UTF-16 byte limit.
   */
  const write = async (store: SecretStore, value: string | null): Promise<void> => {
    const previous = parse(await store.get(key));
    if (value === null) {
      await store.delete(key);
      await removeChunks(store, previous);
      return;
    }
    const encoded = Buffer.from(value, "utf8").toString("base64");
    const count = Math.ceil(encoded.length / CHUNK_SIZE);
    if (count < 1 || count > MAX_CHUNKS)
      throw new Error(`${label} credential is too large to store`);
    const next = { id: randomUUID(), count };
    let written = 0;
    try {
      for (let i = 0; i < count; i++) {
        await store.set(
          chunkKey(key, next.id, i),
          encoded.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE),
        );
        written++;
      }
      await store.set(key, prefix + JSON.stringify(next));
    } catch (error) {
      await removeChunks(store, { ...next, count: written });
      throw error;
    }
    await removeChunks(store, previous);
  };

  return { read, write };
}
