import { randomUUID } from "node:crypto";
import type { SecretStore, StoredSecretKey } from "../secrets";

export const JIRA_SECRET = "jira.oauth" as const;
const PREFIX = "codefactory-jira-chunks:";
const CHUNK_SIZE = 1200;
const MAX_CHUNKS = 1000;

interface Manifest {
  id: string;
  count: number;
}

function manifest(value: string | null): Manifest | null {
  if (!value?.startsWith(PREFIX)) return null;
  const parsed: unknown = JSON.parse(value.slice(PREFIX.length));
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
    throw new Error("Invalid Jira credential metadata in the keychain");
  }
  return { id: parsed.id, count: parsed.count };
}

function chunkKey(id: string, index: number): StoredSecretKey {
  return `jira.oauth.chunk.${id}.${index}`;
}

async function removeChunks(store: SecretStore, entry: Manifest | null): Promise<void> {
  if (!entry) return;
  for (let i = 0; i < entry.count; i++) await store.delete(chunkKey(entry.id, i));
}

/** Reassemble a Jira credential, including the legacy single-entry format. */
export async function readJiraSecret(store: SecretStore): Promise<string | null> {
  const raw = await store.get(JIRA_SECRET);
  const entry = manifest(raw);
  if (!entry) return raw;
  const chunks: string[] = [];
  for (let i = 0; i < entry.count; i++) {
    const chunk = await store.get(chunkKey(entry.id, i));
    if (chunk === null) throw new Error("Jira credential is incomplete in the keychain");
    chunks.push(chunk);
  }
  return Buffer.from(chunks.join(""), "base64").toString("utf8");
}

/**
 * Write new chunks before publishing their manifest, so a failed write preserves the old
 * credential. Values are base64 to keep each entry within Windows' UTF-16 byte limit.
 */
export async function writeJiraSecret(store: SecretStore, value: string | null): Promise<void> {
  const previous = manifest(await store.get(JIRA_SECRET));
  if (value === null) {
    await store.delete(JIRA_SECRET);
    await removeChunks(store, previous);
    return;
  }
  const encoded = Buffer.from(value, "utf8").toString("base64");
  const count = Math.ceil(encoded.length / CHUNK_SIZE);
  if (count < 1 || count > MAX_CHUNKS) throw new Error("Jira credential is too large to store");
  const next = { id: randomUUID(), count };
  let written = 0;
  try {
    for (let i = 0; i < count; i++) {
      await store.set(chunkKey(next.id, i), encoded.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE));
      written++;
    }
    await store.set(JIRA_SECRET, PREFIX + JSON.stringify(next));
  } catch (error) {
    await removeChunks(store, { ...next, count: written });
    throw error;
  }
  await removeChunks(store, previous);
}
