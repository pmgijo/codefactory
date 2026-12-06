import {
  type SecurityFinding,
  type SecurityFindingKind,
  SecuritySeverity,
  SNYK_REGIONS,
  type SnykRegion,
} from "@codefactory/contracts";
import { arr, brief, type FetchLike, int, obj, type Raw, requestJson, str } from "./http";

/**
 * Snyk's REST API, read-only (`docs/security-issues.md`). The token goes as `Authorization: token`,
 * every call names the API version, and lists page with `links.next`.
 */

/** The REST API version CodeFactory reads (a GA version; Snyk keeps each for at least a year). */
export const SNYK_API_VERSION = "2024-10-15";
/** Pages read per list at most (100 items a page). */
const MAX_PAGES = 10;

export interface SnykTargetConfig {
  region: SnykRegion;
  orgId: string;
  token: string;
}

/** A Snyk project: one manifest or one code scan of a target. */
export interface SnykProject {
  id: string;
  name: string;
  type: string;
  targetFile: string | null;
}

function snykErrorText(status: number, body: string): string {
  let said = "";
  try {
    const parsed = JSON.parse(body) as { errors?: { detail?: unknown; title?: unknown }[] };
    said = parsed.errors?.map((e) => String(e.detail ?? e.title ?? "")).join("; ") ?? "";
  } catch {
    // not JSON
  }
  if (status === 401) {
    return "Snyk refused the token: check it, and that it belongs to this region";
  }
  if (status === 403)
    return `The token can't read this organization${said ? `: ${brief(said)}` : ""}`;
  if (status === 404)
    return `Snyk found no such organization or item${said ? `: ${brief(said)}` : ""}`;
  return `Snyk answered ${status}${said ? `: ${brief(said)}` : ""}`;
}

/** The full address of a REST path (`/orgs/…`) or of a `links.next` Snyk returned. */
export function snykUrl(region: SnykRegion, path: string): string {
  const api = SNYK_REGIONS[region];
  if (/^https:\/\//.test(path)) {
    // Only ever follow links to the same API host: the token goes with the request.
    if (new URL(path).origin !== api) throw new Error(`Snyk linked to another host: ${path}`);
    return path;
  }
  const full = path.startsWith("/rest/") ? `${api}${path}` : `${api}/rest${path}`;
  return /[?&]version=/.test(full)
    ? full
    : `${full}${full.includes("?") ? "&" : "?"}version=${SNYK_API_VERSION}`;
}

async function snykGet(fetch: FetchLike, t: SnykTargetConfig, path: string): Promise<Raw> {
  const body = await requestJson(
    fetch,
    "Snyk",
    snykUrl(t.region, path),
    { headers: { authorization: `token ${t.token}`, accept: "application/vnd.api+json" } },
    snykErrorText,
  );
  return obj(body);
}

/** Every item of a paged list, up to `MAX_PAGES` pages; `more` is true when there were more. */
async function snykList(
  fetch: FetchLike,
  t: SnykTargetConfig,
  path: string,
): Promise<{ items: Raw[]; more: boolean }> {
  const items: Raw[] = [];
  let next: string | null = path;
  for (let page = 0; next && page < MAX_PAGES; page++) {
    const body = await snykGet(fetch, t, next);
    items.push(...arr(body.data).map(obj));
    next = str(obj(body.links).next);
  }
  return { items, more: next !== null };
}

/** `GET /self`: who the token is. */
export async function snykSelf(fetch: FetchLike, t: SnykTargetConfig): Promise<string | null> {
  const body = await snykGet(fetch, t, "/self");
  const a = obj(obj(body.data).attributes);
  return str(a.name) ?? str(a.username) ?? str(a.email);
}

const enc = encodeURIComponent;

/**
 * The organization's targets that look like repository `repo` (`owner/name`): its URL when
 * Snyk recorded one, or a name that starts with it.
 */
export async function snykTargets(
  fetch: FetchLike,
  t: SnykTargetConfig,
  repo: string,
): Promise<{ id: string; name: string; url: string | null }[]> {
  const { items } = await snykList(
    fetch,
    t,
    `/orgs/${enc(t.orgId)}/targets?limit=100&display_name=${enc(repo)}`,
  );
  return items.flatMap((item) => {
    const id = str(item.id);
    const a = obj(item.attributes);
    const name = str(a.display_name);
    return id && name ? [{ id, name, url: str(a.url) }] : [];
  });
}

/** The active projects of a target. */
export async function snykProjects(
  fetch: FetchLike,
  t: SnykTargetConfig,
  targetId: string,
): Promise<SnykProject[]> {
  const { items } = await snykList(
    fetch,
    t,
    `/orgs/${enc(t.orgId)}/projects?limit=100&target_id=${enc(targetId)}`,
  );
  return items.flatMap((item) => {
    const id = str(item.id);
    const a = obj(item.attributes);
    if (!id || a.status === "inactive") return [];
    return [
      {
        id,
        name: str(a.name) ?? id,
        type: str(a.type) ?? "",
        targetFile: str(a.target_file),
      },
    ];
  });
}

/** The open, not ignored issues of a project, as findings; `more` when a list was cut. */
export async function snykIssues(
  fetch: FetchLike,
  t: SnykTargetConfig,
  project: SnykProject,
): Promise<{ findings: SecurityFinding[]; more: boolean }> {
  const { items, more } = await snykList(
    fetch,
    t,
    `/orgs/${enc(t.orgId)}/issues?limit=100&status=open&scan_item.type=project&scan_item.id=${enc(project.id)}`,
  );
  const findings = items.flatMap((item) => {
    const f = snykFinding(item, project);
    return f ? [f] : [];
  });
  return { findings, more };
}

const KINDS: Record<string, SecurityFindingKind> = {
  package_vulnerability: "dependency",
  license: "license",
  code: "code",
  secrets: "secret",
  config: "iac",
  cloud: "iac",
  custom: "other",
};

/** One issue from `GET /orgs/{org}/issues` as a finding; null for an ignored or unknown one. Pure. */
export function snykFinding(item: Raw, project: SnykProject): SecurityFinding | null {
  const id = str(item.id);
  const a = obj(item.attributes);
  const severity = SecuritySeverity.safeParse(a.effective_severity_level);
  if (!id || a.ignored === true || a.status === "resolved" || !severity.success) return null;
  const kind = KINDS[String(a.type)] ?? "other";
  let pkg: SecurityFinding["package"] = null;
  let file: string | null = null;
  let line: number | null = null;
  let fix: string | null = null;
  for (const c of arr(a.coordinates).map(obj)) {
    for (const r of arr(c.representations).map(obj)) {
      const dep = obj(r.dependency);
      if (!pkg && str(dep.package_name)) {
        pkg = { name: str(dep.package_name) as string, version: str(dep.package_version) };
      }
      const loc = obj(r.sourceLocation);
      if (!file && str(loc.file)) {
        file = str(loc.file);
        line = int(obj(obj(loc.region).start).line);
      }
    }
    for (const remedy of arr(c.remedies).map(obj)) {
      const d = str(remedy.description);
      if (!fix && d) fix = brief(d);
    }
  }
  if (!file && kind === "iac") file = project.targetFile;
  const problems = arr(a.problems).map(obj);
  const refs = [...new Set(problems.flatMap((p) => (str(p.id) ? [str(p.id) as string] : [])))];
  const advisory = refs.find((r) => r.startsWith("SNYK-"));
  const url =
    problems.map((p) => str(p.url)).find(Boolean) ??
    (advisory ? `https://security.snyk.io/vuln/${advisory}` : null);
  return {
    source: "snyk",
    id,
    title: str(a.title) ?? "Snyk issue",
    severity: severity.data,
    kind,
    package: pkg,
    fix,
    refs,
    file,
    line,
    url,
    where: project.targetFile ?? project.name,
    introducedAt: str(a.created_at),
  };
}
