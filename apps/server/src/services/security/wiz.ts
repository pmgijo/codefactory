import type { SecurityFinding, SecuritySeverity } from "@codefactory/contracts";
import { arr, brief, type FetchLike, int, obj, type Raw, requestJson, str } from "./http";

/**
 * Wiz's GraphQL API, read-only (`docs/security-issues.md`). A service account's client ID and
 * secret buy a bearer token at the token endpoint (`audience=wiz-api`); queries page with
 * `pageInfo.endCursor`.
 *
 * Wiz Code reports two kinds of finding on a repository's default branch: vulnerable libraries
 * (`vulnerabilityFindings` at the CODE stage) and weaknesses in the code itself (`sastFindings`).
 * Their filters narrow by Wiz project and severity; the repository is matched here, by its
 * `owner/repo` name, since a Wiz project usually holds many repositories.
 */

export interface WizTargetConfig {
  apiUrl: string;
  authUrl: string;
  clientId: string;
  clientSecret: string;
}

/** Findings read per page, and pages per kind at most. */
const PAGE_SIZE = 500;
const MAX_PAGES = 10;
/** Severities read: low and informational ones are left out to keep the reads small. */
const READ_SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM"];

function wizErrorText(status: number, body: string): string {
  let said = "";
  try {
    const parsed = JSON.parse(body) as {
      error_description?: unknown;
      errors?: { message?: unknown }[];
    };
    said =
      str(parsed.error_description) ??
      parsed.errors?.map((e) => String(e.message ?? "")).join("; ") ??
      "";
  } catch {
    said = body.length < 200 ? body : "";
  }
  if (status === 401) return "Wiz refused the client ID or secret: check them, or make new ones";
  if (status === 403) {
    return `The service account can't read this${said ? `: ${brief(said)}` : ""} (it needs read:vulnerabilities)`;
  }
  return `Wiz answered ${status}${said ? `: ${brief(said)}` : ""}`;
}

const tokens = new Map<string, { token: string; until: number }>();

/** A bearer token for the service account, reused until a minute before it expires. */
export async function wizToken(
  fetch: FetchLike,
  t: WizTargetConfig,
  now = Date.now(),
): Promise<string> {
  const key = `${t.authUrl}|${t.clientId}|${t.clientSecret.length}`;
  const cached = tokens.get(key);
  if (cached && cached.until > now) return cached.token;
  const body = obj(
    await requestJson(
      fetch,
      "Wiz",
      t.authUrl,
      {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          audience: "wiz-api",
          client_id: t.clientId,
          client_secret: t.clientSecret,
        }).toString(),
      },
      wizErrorText,
    ),
  );
  const token = str(body.access_token);
  if (!token) throw new Error("Wiz gave no access token");
  const seconds = int(body.expires_in) ?? 3600;
  tokens.set(key, { token, until: now + Math.max(seconds - 60, 30) * 1000 });
  return token;
}

/** Forget cached tokens (when the credentials change). */
export function forgetWizTokens(): void {
  tokens.clear();
}

/** Run a GraphQL query; throws with Wiz's own messages when it reports errors. */
export async function wizQuery(
  fetch: FetchLike,
  t: WizTargetConfig,
  query: string,
  variables: Record<string, unknown>,
): Promise<Raw> {
  const token = await wizToken(fetch, t);
  const body = obj(
    await requestJson(
      fetch,
      "Wiz",
      t.apiUrl,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ query, variables }),
      },
      wizErrorText,
    ),
  );
  const errors = arr(body.errors).map((e) => str(obj(e).message) ?? "error");
  if (errors.length) throw new Error(`Wiz: ${brief(errors.join("; "))}`);
  return obj(body.data);
}

/** A cheap query that proves the token can read findings. */
export const WIZ_CHECK_QUERY = `query CodeFactoryCheck {
  vulnerabilityFindings(first: 1, filterBy: { codeToCloudPipelineStage: [CODE] }) {
    nodes { id }
  }
}`;

export const WIZ_LIBRARY_QUERY = `query CodeFactoryLibraryFindings($filterBy: VulnerabilityFindingFilters, $first: Int, $after: String) {
  vulnerabilityFindings(filterBy: $filterBy, first: $first, after: $after) {
    nodes {
      id
      name
      detailedName
      version
      fixedVersion
      severity
      status
      locationPath
      portalUrl
      firstDetectedAt
      vulnerableAsset {
        ... on VulnerableAssetRepositoryBranch { id name repositoryName }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const WIZ_CODE_QUERY = `query CodeFactoryCodeFindings($filterBy: SASTFindingFilters, $first: Int, $after: String) {
  sastFindings(filterBy: $filterBy, first: $first, after: $after) {
    nodes {
      id
      name
      status
      severity
      filePath
      startLine
      createdAt
      resource { id name type }
      weaknesses { id }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

/** The filters for a link: open, default branch, the severities read, its Wiz project if any. */
export function wizFilters(projectId: string): { library: Raw; code: Raw } {
  const library: Raw = {
    status: ["OPEN"],
    codeToCloudPipelineStage: ["CODE"],
    isDefaultBranch: { equals: true },
    severity: READ_SEVERITIES,
  };
  const code: Raw = {
    status: { equals: ["OPEN"] },
    resource: { isDefaultBranch: { equals: true } },
    severity: { equals: READ_SEVERITIES },
  };
  if (projectId) {
    // The two filter types spell the project differently.
    library.projectIdV2 = { equals: [projectId] };
    code.projectId = [projectId];
  }
  return { library, code };
}

const SEVERITIES: Record<string, SecuritySeverity> = {
  CRITICAL: "critical",
  HIGH: "high",
  MEDIUM: "medium",
  LOW: "low",
  INFORMATIONAL: "info",
  INFO: "info",
};

const same = (a: string | null, repo: string) =>
  a !== null && a.toLowerCase() === repo.toLowerCase();

/** A branch asset's name is `owner/repo/branch`: true when it is `repo`'s. */
const branchOf = (name: string | null, repo: string) =>
  name?.toLowerCase().startsWith(`${repo.toLowerCase()}/`) ?? false;

/** A `vulnerabilityFindings` node as a finding of `repo`; null when it is another repo's. Pure. */
export function wizLibraryFinding(node: Raw, repo: string): SecurityFinding | null {
  const asset = obj(node.vulnerableAsset);
  if (!same(str(asset.repositoryName), repo) && !branchOf(str(asset.name), repo)) return null;
  const id = str(node.id);
  const severity = SEVERITIES[String(node.severity)];
  if (!id || !severity) return null;
  const cve = str(node.name);
  const name = str(node.detailedName);
  const fixed = str(node.fixedVersion);
  return {
    source: "wiz",
    id,
    title: cve && name ? `${cve} in ${name}` : (cve ?? name ?? "Vulnerable library"),
    severity,
    kind: "dependency",
    package: name ? { name, version: str(node.version) } : null,
    fix: fixed ? `Upgrade to ${fixed}` : null,
    refs: cve ? [cve] : [],
    file: str(node.locationPath),
    line: null,
    url: str(node.portalUrl),
    where: str(asset.name),
    introducedAt: str(node.firstDetectedAt),
  };
}

/** A `sastFindings` node as a finding of `repo`; null when it is another repo's. Pure. */
export function wizCodeFinding(node: Raw, repo: string): SecurityFinding | null {
  const resource = obj(node.resource);
  if (!branchOf(str(resource.name), repo)) return null;
  const id = str(node.id);
  const severity = SEVERITIES[String(node.severity)];
  if (!id || !severity) return null;
  const refs = arr(node.weaknesses).flatMap((w) =>
    str(obj(w).id) ? [str(obj(w).id) as string] : [],
  );
  const title = str(node.name) ?? "Code weakness";
  return {
    source: "wiz",
    id,
    title,
    severity,
    kind: /secret/i.test(title) ? "secret" : "code",
    package: null,
    fix: null,
    refs,
    file: str(node.filePath),
    line: int(node.startLine),
    url: null,
    where: str(resource.name),
    introducedAt: str(node.createdAt),
  };
}

/** Every page of a findings query, mapped and matched to `repo`; `more` when pages were left. */
async function readAll(
  fetch: FetchLike,
  t: WizTargetConfig,
  query: string,
  field: string,
  filterBy: Raw,
  map: (node: Raw) => SecurityFinding | null,
): Promise<{ findings: SecurityFinding[]; more: boolean }> {
  const findings: SecurityFinding[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await wizQuery(fetch, t, query, { filterBy, first: PAGE_SIZE, after });
    const conn = obj(data[field]);
    for (const node of arr(conn.nodes).map(obj)) {
      const f = map(node);
      if (f) findings.push(f);
    }
    const info = obj(conn.pageInfo);
    after = info.hasNextPage === true ? str(info.endCursor) : null;
    if (!after) return { findings, more: false };
  }
  return { findings, more: true };
}

/** The open findings of repository `repo` (`owner/name`), within Wiz project `projectId` if set. */
export async function wizFindings(
  fetch: FetchLike,
  t: WizTargetConfig,
  link: { repository: string; projectId: string },
): Promise<{ findings: SecurityFinding[]; more: boolean }> {
  const filters = wizFilters(link.projectId);
  const [library, code] = await Promise.all([
    readAll(fetch, t, WIZ_LIBRARY_QUERY, "vulnerabilityFindings", filters.library, (n) =>
      wizLibraryFinding(n, link.repository),
    ),
    readAll(fetch, t, WIZ_CODE_QUERY, "sastFindings", filters.code, (n) =>
      wizCodeFinding(n, link.repository),
    ),
  ]);
  return { findings: [...library.findings, ...code.findings], more: library.more || code.more };
}
