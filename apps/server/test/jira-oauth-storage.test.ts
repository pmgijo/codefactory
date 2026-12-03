import { describe, expect, it } from "vitest";
import { JiraOAuth } from "../src/services/jira/oauth";
import { JIRA_SECRET, readJiraSecret, writeJiraSecret } from "../src/services/jira/secret";
import { MemorySecretStore, type StoredSecretKey } from "../src/services/secrets";

class LimitedStore extends MemorySecretStore {
  readonly keys = new Set<StoredSecretKey>();
  failNextChunk = false;

  override async set(key: StoredSecretKey, value: string): Promise<void> {
    if (Buffer.byteLength(value, "utf16le") > 2560) throw new Error("credential too large");
    if (this.failNextChunk && key.startsWith("jira.oauth.chunk.")) {
      this.failNextChunk = false;
      throw new Error("keychain write failed");
    }
    await super.set(key, value);
    this.keys.add(key);
  }

  override async delete(key: StoredSecretKey): Promise<void> {
    await super.delete(key);
    this.keys.delete(key);
  }
}

describe("Jira OAuth keychain storage", () => {
  it("persists large tokens across instances and removes all entries on sign-out", async () => {
    const store = new LimitedStore();
    const oauth = new JiraOAuth(store, () => "http://127.0.0.1:4318/api/jira/callback");
    const tokens = {
      access_token: "at".repeat(3000),
      refresh_token: "rt".repeat(2000),
      token_type: "Bearer",
    };
    await oauth.saveClientInformation({ client_id: "client" });
    await oauth.saveTokens(tokens);
    expect(store.keys.size).toBeGreaterThan(2);
    const restarted = new JiraOAuth(store, () => "http://127.0.0.1:4318/api/jira/callback");
    expect(await restarted.tokens()).toEqual(tokens);
    expect(await restarted.clientInformation()).toEqual({ client_id: "client" });
    await restarted.clear();
    expect(store.keys.size).toBe(0);
    expect(await restarted.signedIn()).toBe(false);
  });

  it("preserves legacy values and the old credential if writing new chunks fails", async () => {
    const store = new LimitedStore();
    await store.set(JIRA_SECRET, '{"tokens":{"access_token":"legacy","token_type":"Bearer"}}');
    const oauth = new JiraOAuth(store, () => "http://127.0.0.1:4318/api/jira/callback");
    store.failNextChunk = true;
    await expect(oauth.saveTokens({ access_token: "new", token_type: "Bearer" })).rejects.toThrow(
      "keychain write failed",
    );
    expect((await oauth.tokens())?.access_token).toBe("legacy");
    await oauth.saveTokens({ access_token: "new", token_type: "Bearer" });
    expect((await new JiraOAuth(store, () => "").tokens())?.access_token).toBe("new");
  });

  it("round-trips Unicode and reports missing chunks", async () => {
    const store = new LimitedStore();
    const text = "é😀".repeat(2000);
    await writeJiraSecret(store, text);
    expect(await readJiraSecret(store)).toBe(text);
    const chunk = [...store.keys].find((key) => key.startsWith("jira.oauth.chunk."));
    if (!chunk) throw new Error("Expected a credential chunk");
    await store.delete(chunk);
    await expect(readJiraSecret(store)).rejects.toThrow("Jira credential is incomplete");
  });
});
