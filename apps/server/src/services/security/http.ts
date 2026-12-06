/**
 * The HTTP both security sources use (`docs/security-issues.md`): a request with a deadline, and
 * an error that says what went wrong without the credentials.
 */

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** A call that failed: `status` is the HTTP status, 0 when the server couldn't be reached. */
export class SecurityApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 20_000;

/** Send a request and read its JSON body. Throws `SecurityApiError` with `name`'s words. */
export async function requestJson(
  fetch: FetchLike,
  name: string,
  url: string,
  init: RequestInit,
  errorText: (status: number, body: string) => string,
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    throw new SecurityApiError(`Couldn't reach ${name} at ${new URL(url).origin}: ${why}`, 0);
  }
  if (!res.ok) {
    const said = await res.text().catch(() => "");
    throw new SecurityApiError(errorText(res.status, said), res.status);
  }
  try {
    return await res.json();
  } catch {
    throw new SecurityApiError(`${name} answered with something that isn't JSON`, res.status);
  }
}

export type Raw = Record<string, unknown>;
export const obj = (v: unknown): Raw => (v && typeof v === "object" ? (v as Raw) : {});
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
export const int = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) ? v : null;

/** At most `max` characters of a message from a server, on one line. */
export function brief(text: string, max = 300): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}
