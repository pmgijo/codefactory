import { createHash, randomBytes } from "node:crypto";
import { MICROSOFT_LOGIN_URL, type TeamsSettings, teamsScopes } from "@codefactory/contracts";
import { chunkedSecret } from "../chunked-secret";
import type { SecretStore } from "../secrets";

/**
 * The sign-in to Microsoft for Teams (`docs/teams-meeting-source.md`): OAuth 2.0 authorization
 * code with PKCE, as a public client (the app registered for CodeFactory in the person's
 * organisation; no client secret exists). The tokens live in the OS keychain (`teams.oauth`),
 * never in a file, a log or an API answer; the sign-in in progress (its `state` and code
 * verifier) only in memory, for ten minutes. Only Microsoft's sign-in host is ever contacted.
 */

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const secret = chunkedSecret("teams.oauth", "Teams");

/** How long a sign-in may wait for the browser to come back. */
const PENDING_MS = 10 * 60_000;
/** Refresh this long before the access token runs out. */
const EARLY_MS = 2 * 60_000;

interface Saved {
  /** Which app and organisation the tokens are for: a change in settings means signing in again. */
  tenantId: string;
  clientId: string;
  scope: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
}

interface Pending {
  state: string;
  verifier: string;
  redirectUri: string;
  settings: TeamsSettings;
  expiresAt: number;
}

/** Microsoft said no: the sign-in must be done again (expired, revoked, or settings changed). */
export class TeamsSignInNeeded extends Error {}

const base64url = (bytes: Buffer) => bytes.toString("base64url");

export class TeamsOAuth {
  private saved: Saved | null = null;
  private loaded = false;
  private pending: Pending | null = null;
  private refreshing: Promise<Saved> | null = null;

  constructor(
    private readonly secrets: SecretStore,
    private readonly fetch: FetchLike,
    private readonly now: () => number = Date.now,
    /** Whether to ask for SharePoint and OneDrive files too (Product Studio's sources). */
    private readonly files: () => boolean = () => false,
  ) {}

  private endpoint(tenantId: string, path: "authorize" | "token"): string {
    return `${MICROSOFT_LOGIN_URL}/${encodeURIComponent(tenantId)}/oauth2/v2.0/${path}`;
  }

  /** Start a sign-in: the page to open, which only the browser coming back with `state` finishes. */
  begin(settings: TeamsSettings, redirectUri: string): string {
    const verifier = base64url(randomBytes(32));
    const state = base64url(randomBytes(24));
    this.pending = {
      state,
      verifier,
      redirectUri,
      settings,
      expiresAt: this.now() + PENDING_MS,
    };
    const url = new URL(this.endpoint(settings.tenantId, "authorize"));
    url.search = new URLSearchParams({
      client_id: settings.clientId,
      response_type: "code",
      redirect_uri: redirectUri,
      response_mode: "query",
      scope: teamsScopes(settings, { files: this.files() }).join(" "),
      state,
      code_challenge: base64url(createHash("sha256").update(verifier).digest()),
      code_challenge_method: "S256",
      prompt: "select_account",
    }).toString();
    return url.toString();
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

  /** Forget the sign-in in progress. */
  end(): void {
    this.pending = null;
  }

  /** Finish the sign-in this server started: exchange the code for tokens and keep them. */
  async finish(code: string | undefined, state: string | undefined): Promise<void> {
    const p = this.live();
    if (!p || !state || state !== p.state) {
      throw new Error("This sign-in wasn't started here, or it expired: start it again");
    }
    if (!code) throw new Error("Microsoft sent no sign-in code back");
    this.end();
    const saved = await this.token(p.settings.tenantId, p.settings.clientId, {
      grant_type: "authorization_code",
      code,
      redirect_uri: p.redirectUri,
      code_verifier: p.verifier,
      scope: teamsScopes(p.settings, { files: this.files() }).join(" "),
    });
    await this.store(saved);
  }

  /** A token request to Microsoft; its answer becomes what is kept. */
  private async token(
    tenantId: string,
    clientId: string,
    form: Record<string, string>,
  ): Promise<Saved> {
    const response = await this.fetch(this.endpoint(tenantId, "token"), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ client_id: clientId, ...form }).toString(),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok || typeof body.access_token !== "string") {
      const said =
        typeof body.error_description === "string"
          ? body.error_description.split("\r\n")[0]
          : `HTTP ${response.status}`;
      throw new TeamsSignInNeeded(`Microsoft refused the sign-in: ${said}`);
    }
    return {
      tenantId,
      clientId,
      scope: typeof body.scope === "string" ? body.scope : "",
      accessToken: body.access_token,
      refreshToken: typeof body.refresh_token === "string" ? body.refresh_token : null,
      expiresAt: this.now() + (typeof body.expires_in === "number" ? body.expires_in : 3600) * 1000,
    };
  }

  private async load(): Promise<Saved | null> {
    if (!this.loaded) {
      const raw = await secret.read(this.secrets);
      try {
        this.saved = raw ? (JSON.parse(raw) as Saved) : null;
      } catch {
        this.saved = null;
      }
      this.loaded = true;
    }
    return this.saved;
  }

  private async store(saved: Saved | null): Promise<void> {
    await secret.write(this.secrets, saved ? JSON.stringify(saved) : null);
    this.saved = saved;
    this.loaded = true;
  }

  /** The tokens kept, when they belong to the app and organisation in settings. */
  private async current(settings: TeamsSettings): Promise<Saved | null> {
    const saved = await this.load();
    if (!saved) return null;
    return saved.tenantId === settings.tenantId && saved.clientId === settings.clientId
      ? saved
      : null;
  }

  /** Whether tokens are kept for these settings (signed in, as far as CodeFactory knows). */
  async signedIn(settings: TeamsSettings): Promise<boolean> {
    return (await this.current(settings)) !== null;
  }

  /** Whether the kept sign-in includes reading transcripts. */
  async canReadTranscripts(settings: TeamsSettings): Promise<boolean> {
    const saved = await this.current(settings);
    return Boolean(saved?.scope.toLowerCase().includes("onlinemeetingtranscript.read.all"));
  }

  /** A live access token, refreshed when it is about to run out. */
  async accessToken(settings: TeamsSettings): Promise<string> {
    const saved = await this.current(settings);
    if (!saved) throw new TeamsSignInNeeded("Sign in to Microsoft Teams first");
    if (saved.expiresAt - EARLY_MS > this.now()) return saved.accessToken;
    if (!saved.refreshToken)
      throw new TeamsSignInNeeded("The Teams sign-in expired: sign in again");
    this.refreshing ??= this.token(saved.tenantId, saved.clientId, {
      grant_type: "refresh_token",
      refresh_token: saved.refreshToken,
      scope: saved.scope || teamsScopes(settings, { files: this.files() }).join(" "),
    })
      .then(async (next) => {
        // Microsoft may not send a new refresh token; keep the old one then.
        const kept = { ...next, refreshToken: next.refreshToken ?? saved.refreshToken };
        await this.store(kept);
        return kept;
      })
      .finally(() => {
        this.refreshing = null;
      });
    return (await this.refreshing).accessToken;
  }

  /** Sign out: forget the tokens. */
  async clear(): Promise<void> {
    this.end();
    await this.store(null);
  }
}
