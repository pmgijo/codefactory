import {
  isSonarCloud,
  SONAR_ISSUES_MAX,
  type SonarCondition,
  type SonarHotspot,
  type SonarIssue,
  type SonarKey,
  type SonarProjectReport,
} from "@codefactory/contracts";

/**
 * Sonar's Web API, read-only (`docs/sonar.md`): the same calls work on SonarQube Server and
 * SonarCloud. The token goes as the login of HTTP basic auth, which every version accepts.
 */

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface SonarTarget {
  /** The server's address, without a trailing slash. */
  url: string;
  /** SonarCloud's organization; empty elsewhere. */
  organization: string;
  token: string;
}

/** What a report is about: a pull request's analysis, or a branch's. */
export type SonarScope = { pullRequest: number } | { branch: string };

/** A Sonar call that failed: `status` is the HTTP status, 0 when the server couldn't be reached. */
export class SonarError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 15_000;

/** The query string for a call: the scope, SonarCloud's organization, and the rest. */
export function sonarQuery(
  target: Pick<SonarTarget, "url" | "organization">,
  scope: SonarScope | null,
  params: Record<string, string>,
): string {
  const q = new URLSearchParams(params);
  if (scope && "pullRequest" in scope) q.set("pullRequest", String(scope.pullRequest));
  else if (scope) q.set("branch", scope.branch);
  if (isSonarCloud(target.url) && target.organization) q.set("organization", target.organization);
  return q.toString();
}

/** The project's page on the Sonar server, for the pull request or branch. */
export function sonarDashboardUrl(url: string, key: string, scope: SonarScope): string {
  const q = new URLSearchParams({ id: key });
  if ("pullRequest" in scope) q.set("pullRequest", String(scope.pullRequest));
  else q.set("branch", scope.branch);
  return `${url}/dashboard?${q}`;
}

/** GET `path` from the server: JSON, or text with `text: true`. Throws `SonarError`. */
export async function sonarGet(
  fetch: FetchLike,
  target: SonarTarget,
  path: string,
  opts: { text?: boolean } = {},
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${target.url}${path}`, {
      headers: {
        authorization: `Basic ${Buffer.from(`${target.token}:`).toString("base64")}`,
        accept: opts.text ? "text/plain" : "application/json",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    throw new SonarError(`Couldn't reach ${target.url}: ${why}`, 0);
  }
  if (!res.ok) {
    const said = await res.text().catch(() => "");
    throw new SonarError(sonarErrorText(res.status, said), res.status);
  }
  return opts.text ? res.text() : res.json();
}

/** A failed call said plainly: the server's own message when it gives one. */
export function sonarErrorText(status: number, body: string): string {
  let said = "";
  try {
    const parsed = JSON.parse(body) as { errors?: { msg?: unknown }[] };
    said = parsed.errors?.map((e) => String(e.msg ?? "")).join("; ") ?? "";
  } catch {
    // not JSON
  }
  if (status === 401) return "Sonar refused the token: check it, or make a new one";
  if (status === 403) return `The token can't read this${said ? `: ${said}` : ""}`;
  return `Sonar answered ${status}${said ? `: ${said}` : ""}`;
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" ? (v as Raw) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const int = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) ? v : null;
const GATE = new Set(["OK", "WARN", "ERROR", "NONE"]);
const gateOf = (v: unknown) =>
  (GATE.has(String(v)) ? String(v) : "NONE") as "OK" | "WARN" | "ERROR" | "NONE";

/** A total from Sonar's paging (`paging.total`, or `total` on older servers). */
function totalOf(body: Raw, listed: number): number {
  return int(obj(body.paging).total) ?? int(body.total) ?? listed;
}

/**
 * A component key (`<project>:<path>`) as a path from the repository root: the part after the
 * project key, under the link's folder when Sonar's paths are relative to it.
 */
export function fileOf(component: unknown, link: SonarKey): string | null {
  const c = str(component);
  if (!c) return null;
  const prefix = `${link.key}:`;
  if (!c.startsWith(prefix)) return null;
  const rel = c.slice(prefix.length);
  if (!rel) return null;
  if (!link.path || rel === link.path || rel.startsWith(`${link.path}/`)) return rel;
  return `${link.path}/${rel}`;
}

/** `api/qualitygates/project_status`: the gate and its conditions that aren't OK. */
export function parseGate(body: unknown): {
  gate: "OK" | "WARN" | "ERROR" | "NONE";
  conditions: SonarCondition[];
} {
  const status = obj(obj(body).projectStatus);
  const conditions = arr(status.conditions)
    .map(obj)
    .map((c) => ({
      metric: str(c.metricKey) ?? "unknown",
      status: gateOf(c.status),
      comparator: str(c.comparator),
      threshold: str(c.errorThreshold) ?? str(c.warningThreshold),
      actual: str(c.actualValue),
    }))
    .filter((c) => c.status !== "OK");
  return { gate: gateOf(status.status), conditions };
}

/** The highest of the issue's impacts' severities (newer servers), else its severity. */
function severityOf(issue: Raw): string | null {
  const order = ["BLOCKER", "HIGH", "MEDIUM", "LOW", "INFO"];
  const impacts = arr(issue.impacts)
    .map((i) => str(obj(i).severity))
    .filter((s): s is string => s !== null)
    .sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return str(issue.severity) ?? impacts[0] ?? null;
}

/** `api/issues/search`: the open issues, each with its file from the repository root. */
export function parseIssues(
  body: unknown,
  link: SonarKey,
): { issues: SonarIssue[]; total: number } {
  const b = obj(body);
  const issues = arr(b.issues)
    .map(obj)
    .slice(0, SONAR_ISSUES_MAX)
    .map((i) => ({
      key: str(i.key) ?? "",
      rule: str(i.rule) ?? "unknown",
      severity: severityOf(i),
      type: str(i.type),
      message: str(i.message) ?? "",
      file: fileOf(i.component, link),
      line: int(i.line) ?? int(obj(i.textRange).startLine),
    }));
  return { issues, total: totalOf(b, issues.length) };
}

/** `api/hotspots/search`: the hotspots still to review. */
export function parseHotspots(
  body: unknown,
  link: SonarKey,
): { hotspots: SonarHotspot[]; total: number } {
  const b = obj(body);
  const hotspots = arr(b.hotspots)
    .map(obj)
    .slice(0, SONAR_ISSUES_MAX)
    .map((h) => ({
      key: str(h.key) ?? "",
      rule: str(h.ruleKey) ?? str(obj(h.rule).key),
      probability: str(h.vulnerabilityProbability),
      message: str(h.message) ?? "",
      file: fileOf(h.component, link),
      line: int(h.line) ?? int(obj(h.textRange).startLine),
    }));
  return { hotspots, total: totalOf(b, hotspots.length) };
}

/**
 * What Sonar says about one Sonar project for the pull request or branch: its gate, and its
 * issues and hotspots. Null when Sonar has no analysis of it there (a PR that didn't touch it).
 */
export async function readProject(
  fetch: FetchLike,
  target: SonarTarget,
  link: SonarKey,
  scope: SonarScope,
): Promise<SonarProjectReport | null> {
  const base = {
    key: link.key,
    path: link.path,
    url: sonarDashboardUrl(target.url, link.key, scope),
  };
  let gate: ReturnType<typeof parseGate>;
  try {
    gate = parseGate(
      await sonarGet(
        fetch,
        target,
        `/api/qualitygates/project_status?${sonarQuery(target, scope, { projectKey: link.key })}`,
      ),
    );
  } catch (error) {
    // No analysis of this project for the PR or branch.
    if (error instanceof SonarError && error.status === 404) return null;
    const said = error instanceof Error ? error.message : String(error);
    return {
      ...base,
      gate: null,
      conditions: [],
      issues: [],
      issuesTotal: 0,
      hotspots: [],
      hotspotsTotal: 0,
      error: said,
    };
  }
  const issuesQuery = sonarQuery(target, scope, {
    componentKeys: link.key,
    resolved: "false",
    ps: String(SONAR_ISSUES_MAX),
    s: "SEVERITY",
    asc: "false",
  });
  const hotspotsQuery = sonarQuery(target, scope, {
    projectKey: link.key,
    status: "TO_REVIEW",
    ps: String(SONAR_ISSUES_MAX),
  });
  const [issues, hotspots] = await Promise.allSettled([
    sonarGet(fetch, target, `/api/issues/search?${issuesQuery}`).then((b) => parseIssues(b, link)),
    sonarGet(fetch, target, `/api/hotspots/search?${hotspotsQuery}`).then((b) =>
      parseHotspots(b, link),
    ),
  ]);
  const failed = [issues, hotspots].find((r) => r.status === "rejected");
  return {
    ...base,
    gate: gate.gate,
    conditions: gate.conditions,
    issues: issues.status === "fulfilled" ? issues.value.issues : [],
    issuesTotal: issues.status === "fulfilled" ? issues.value.total : 0,
    hotspots: hotspots.status === "fulfilled" ? hotspots.value.hotspots : [],
    hotspotsTotal: hotspots.status === "fulfilled" ? hotspots.value.total : 0,
    error:
      failed?.status === "rejected"
        ? failed.reason instanceof Error
          ? failed.reason.message
          : String(failed.reason)
        : null,
  };
}
