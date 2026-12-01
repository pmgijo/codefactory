import { randomBytes } from "node:crypto";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import type { SecretStore } from "../secrets";
import { readJiraSecret, writeJiraSecret } from "./secret";

/**
 * The sign-in to Atlassian's MCP server (`docs/jira-issue-source.md` §4): OAuth 2.1 in the
 * browser, run by the MCP SDK (discovery, client registration, PKCE, refresh), with what it keeps
 * stored here: the registered client and the tokens in the OS keychain (`jira.oauth`), never in a
 * file, a log or an API answer; the sign-in in progress (its `state` and code verifier) in memory
 * only, for ten minutes.
 */

/** The keychain entry that holds the client and tokens, as JSON. */
export { JIRA_SECRET } from "./secret";

/** How long a sign-in may wait for the browser to come back. */
const PENDING_MS = 10 * 60_000;

interface Saved {
  /** The redirect URL the client was registered with: a new port needs a new registration. */
  redirectUrl?: string;
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
}

interface Pending {
  state: string;
  verifier: string | null;
  authorizeUrl: string | null;
  expiresAt: number;
}

export class JiraOAuth implements OAuthClientProvider {
  private saved: Saved | null = null;
  private loaded = false;
  private pending: Pending | null = null;

  constructor(
    private readonly secrets: SecretStore,
    /** Where Atlassian sends the browser back: the server's `/api/jira/callback`. */
    private readonly callbackUrl: () => string,
    private readonly now: () => number = Date.now,
  ) {}

  get redirectUrl(): string {
    return this.callbackUrl();
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "CodeFactory",
      redirect_uris: [this.callbackUrl()],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  /** Start a sign-in: a new `state`, which only the browser coming back with it can finish. */
  begin(): void {
    this.pending = {
      state: randomBytes(24).toString("base64url"),
      verifier: null,
      authorizeUrl: null,
      expiresAt: this.now() + PENDING_MS,
    };
  }

  /** The sign-in in progress, if it hasn't expired. */
  private live(): Pending | null {
    if (this.pending && this.pending.expiresAt < this.now()) this.pending = null;
    return this.pending;
  }

  /** Whether a sign-in waits for the browser. */
  get waiting(): boolean {
    return this.live() !== null;
  }

  /** The page the browser opens to sign in, once the SDK chose it. */
  get authorizeUrl(): string | null {
    return this.live()?.authorizeUrl ?? null;
  }

  /** Whether `state` is the one the sign-in in progress sent. */
  matches(state: string | undefined): boolean {
    const p = this.live();
    return Boolean(p && state && state === p.state);
  }

  /** Forget the sign-in in progress (finished, failed or abandoned). */
  end(): void {
    this.pending = null;
  }

  state(): string {
    const p = this.live();
    if (!p) throw new Error("No sign-in to Atlassian is in progress");
    return p.state;
  }

  redirectToAuthorization(url: URL): void {
    const p = this.live();
    if (p) p.authorizeUrl = url.toString();
  }

  saveCodeVerifier(verifier: string): void {
    const p = this.live();
    if (p) p.verifier = verifier;
  }

  codeVerifier(): string {
    const v = this.live()?.verifier;
    if (!v) throw new Error("The sign-in to Atlassian expired: start it again");
    return v;
  }

  private async load(): Promise<Saved> {
    if (!this.loaded) {
      const raw = await readJiraSecret(this.secrets);
      try {
        this.saved = raw ? (JSON.parse(raw) as Saved) : {};
      } catch {
        this.saved = {};
      }
      this.loaded = true;
    }
    return this.saved ?? {};
  }

  private async save(change: (s: Saved) => Saved): Promise<void> {
    const next = change(await this.load());
    try {
      await writeJiraSecret(
        this.secrets,
        !next.client && !next.tokens ? null : JSON.stringify(next),
      );
      this.saved = next;
    } catch (error) {
      this.loaded = false;
      this.saved = null;
      throw error;
    }
  }

  async clientInformation(): Promise<OAuthClientInformationMixed | undefined> {
    const s = await this.load();
    // A client registered for another port can't take the browser back here: register again.
    return s.redirectUrl === this.callbackUrl() ? s.client : undefined;
  }

  async saveClientInformation(client: OAuthClientInformationMixed): Promise<void> {
    await this.save((s) => ({ ...s, client, redirectUrl: this.callbackUrl() }));
  }

  async tokens(): Promise<OAuthTokens | undefined> {
    return (await this.load()).tokens;
  }

  async saveTokens(tokens: OAuthTokens): Promise<void> {
    await this.save((s) => ({ ...s, tokens }));
  }

  async invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    if (scope === "verifier" || scope === "discovery") return;
    await this.save((s) =>
      scope === "all"
        ? {}
        : scope === "client"
          ? { tokens: s.tokens }
          : { ...s, tokens: undefined },
    );
  }

  /** Whether tokens are stored (signed in, as far as CodeFactory knows). */
  async signedIn(): Promise<boolean> {
    return Boolean((await this.load()).tokens);
  }

  /** Sign out: forget the tokens and the client. */
  async clear(): Promise<void> {
    this.end();
    await this.save(() => ({}));
  }
}
