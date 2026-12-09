import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type BrowserContext, chromium } from "playwright-core";
import { z } from "zod";
import { chunkedSecret } from "../chunked-secret";
import type { SecretStore } from "../secrets";
import type { FetchLike } from "./oauth";

const CLIENT = "5e3ce6c0-2b1f-4285-8d4b-75ee78787346";
const RESOURCE = "https://api.spaces.skype.com";
const secret = chunkedSecret("teams.web", "Teams web");
const savedSchema = z.object({
  tenant: z.string().regex(/^[a-f0-9-]{36}$/i),
  token: z.string().min(1),
  refresh: z.string().nullable(),
  expires: z.number().finite(),
});
type Saved = z.infer<typeof savedSchema>;

/** Teams web's MSAL cache entries for one account. */
export function cacheToken(entries: unknown[], now = Date.now()): Saved | null {
  const parsed = entries.flatMap((e) => {
    const result = z
      .object({
        secret: z.string(),
        credentialType: z.string(),
        target: z.string().optional(),
        homeAccountId: z.string().optional(),
        clientId: z.string().optional(),
        expiresOn: z.coerce.number().optional(),
      })
      .safeParse(e);
    return result.success ? [result.data] : [];
  });
  const access = parsed.find(
    (e) =>
      e.credentialType.toLowerCase() === "accesstoken" &&
      e.target?.toLowerCase().includes("api.spaces.skype.com") &&
      (e.expiresOn ?? 0) * 1000 > now + 120_000,
  );
  if (!access) return null;
  const payload = access.secret.split(".")[1];
  if (!payload) return null;
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const tenant = z.object({ tid: z.string().regex(/^[a-f0-9-]{36}$/i) }).safeParse(claims);
  if (!tenant.success) return null;
  const refresh = parsed.find(
    (e) =>
      e.credentialType.toLowerCase() === "refreshtoken" &&
      Boolean(access.homeAccountId) &&
      e.homeAccountId === access.homeAccountId &&
      (!e.clientId || e.clientId.toLowerCase() === CLIENT),
  );
  return {
    tenant: tenant.data.tid,
    token: access.secret,
    refresh: refresh?.secret ?? null,
    expires: (access.expiresOn ?? 0) * 1000,
  };
}

function browserPath(): string {
  if (process.platform !== "win32")
    throw new Error("Teams web sign-in is currently available on Windows only.");
  const candidates = [
    process.env.CHROME_PATH,
    join(
      process.env.ProgramFiles ?? "C:\\Program Files",
      "Google",
      "Chrome",
      "Application",
      "chrome.exe",
    ),
    join(
      process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
      "Microsoft",
      "Edge",
      "Application",
      "msedge.exe",
    ),
    join(
      process.env.ProgramFiles ?? "C:\\Program Files",
      "Microsoft",
      "Edge",
      "Application",
      "msedge.exe",
    ),
  ];
  const found = candidates.find((candidate) => candidate && existsSync(candidate));
  if (!found) throw new Error("Chrome or Edge was not found. Set CHROME_PATH to its executable.");
  return found;
}

function browserProxy():
  | { server: string; bypass?: string; username?: string; password?: string }
  | undefined {
  const raw = process.env.HTTPS_PROXY ?? process.env.https_proxy;
  if (!raw) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("HTTPS_PROXY is not a valid proxy URL.");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !url.hostname ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("HTTPS_PROXY is not a supported proxy URL.");
  }
  return {
    server: `${url.protocol}//${url.host}`,
    bypass: process.env.NO_PROXY ?? process.env.no_proxy,
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
  };
}

export class TeamsWebAuth {
  private pending = false;
  private generation = 0;
  private failure: string | null = null;
  private refreshing: Promise<string> | null = null;
  private loginPromise: Promise<void> | null = null;
  private context: BrowserContext | null = null;

  constructor(
    private readonly secrets: SecretStore,
    private readonly fetch: FetchLike,
    private readonly now: () => number = Date.now,
  ) {}

  get waiting(): boolean {
    return this.pending;
  }

  get error(): string | null {
    return this.failure;
  }

  private async load(): Promise<Saved | null> {
    const raw = await secret.read(this.secrets);
    if (!raw) return null;
    try {
      return savedSchema.parse(JSON.parse(raw));
    } catch {
      throw new Error(
        "The Teams web sign-in in the keychain is invalid. Sign out and sign in again.",
      );
    }
  }

  async signedIn(): Promise<boolean> {
    return (await this.load()) !== null;
  }

  begin(): void {
    if (this.pending) return;
    const generation = ++this.generation;
    this.pending = true;
    this.failure = null;
    this.loginPromise = this.login(generation)
      .catch((error: unknown) => {
        if (generation === this.generation) {
          this.failure = error instanceof Error ? error.message : "Teams sign-in failed.";
        }
      })
      .finally(() => {
        if (generation === this.generation) this.pending = false;
        this.loginPromise = null;
      });
  }

  private async login(generation: number): Promise<void> {
    const executablePath = browserPath();
    const profile = await mkdtemp(join(homedir(), ".codefactory-teams-"));
    try {
      const context = await chromium.launchPersistentContext(profile, {
        executablePath,
        headless: false,
        proxy: browserProxy(),
      });
      this.context = context;
      try {
        const page = context.pages()[0] ?? (await context.newPage());
        try {
          await page.goto("https://teams.microsoft.com/?web=1", {
            waitUntil: "domcontentloaded",
            timeout: 60_000,
          });
        } catch (error) {
          if (!(error instanceof Error) || !error.message.includes("net::ERR_ABORTED")) throw error;
        }
        const deadline = this.now() + 300_000;
        while (this.now() < deadline && generation === this.generation) {
          if (page.isClosed())
            throw new Error("The Teams sign-in window was closed before sign-in completed.");
          if (new URL(page.url()).hostname === "teams.microsoft.com") {
            try {
              const entries: unknown[] = await page.evaluate(() => {
                const out: unknown[] = [];
                for (let i = 0; i < localStorage.length; i++) {
                  const key = localStorage.key(i);
                  const value = key ? localStorage.getItem(key) : null;
                  if (value) {
                    try {
                      out.push(JSON.parse(value));
                    } catch {
                      /* not an MSAL cache entry */
                    }
                  }
                }
                return out;
              });
              const saved = cacheToken(entries, this.now());
              if (saved && generation === this.generation) {
                await secret.write(this.secrets, JSON.stringify(saved));
                return;
              }
            } catch (error) {
              if (
                !(error instanceof Error) ||
                !error.message.includes("Execution context was destroyed")
              )
                throw error;
            }
          }
          await sleep(2_000);
        }
        if (generation === this.generation) throw new Error("Teams sign-in timed out. Try again.");
      } finally {
        await context.close();
        this.context = null;
      }
    } finally {
      await rm(profile, { recursive: true, force: true });
    }
  }

  async accessToken(): Promise<string> {
    const saved = await this.load();
    if (!saved) throw new Error("Sign in to Teams first.");
    if (saved.expires > this.now() + 120_000) return saved.token;
    if (!saved.refresh) throw new Error("The Teams web sign-in expired. Sign in again.");
    this.refreshing ??= this.refresh(saved).finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async refresh(saved: Saved): Promise<string> {
    const response = await this.fetch(
      `https://login.microsoftonline.com/${saved.tenant}/oauth2/v2.0/token`,
      {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: "https://teams.microsoft.com",
        },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: CLIENT,
          refresh_token: saved.refresh ?? "",
          scope: `${RESOURCE}/.default offline_access`,
        }).toString(),
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (!response.ok)
      throw new Error(`Teams sign-in refresh failed (HTTP ${response.status}). Sign in again.`);
    const data = z
      .object({
        access_token: z.string().min(1),
        refresh_token: z.string().optional(),
        expires_in: z.number().positive(),
      })
      .parse(await response.json());
    const next = {
      ...saved,
      token: data.access_token,
      refresh: data.refresh_token ?? saved.refresh,
      expires: this.now() + data.expires_in * 1000,
    };
    await secret.write(this.secrets, JSON.stringify(next));
    return next.token;
  }

  async clear(): Promise<void> {
    this.generation++;
    this.pending = false;
    this.failure = null;
    if (this.context) await this.context.close();
    await this.loginPromise;
    if (this.refreshing) {
      try {
        await this.refreshing;
      } catch {
        // A failed refresh must not prevent signing out.
      }
    }
    await secret.write(this.secrets, null);
  }
}
