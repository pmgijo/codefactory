import {
  type SecurityFinding,
  type SecuritySeverity,
  SONAR_FINDINGS_MAX,
  type SonarKey,
} from "@codefactory/contracts";
import { type FetchLike, fileOf, type SonarTarget, sonarGet, sonarQuery } from "../sonar/client";

/**
 * SonarQube as a source of issues to fix (`docs/security-issues.md`): the open issues of each of
 * the project's Sonar projects on the main branch, through the same read-only Web API and token
 * as the pull request reports (`docs/sonar.md`).
 */

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" ? (v as Raw) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const int = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) ? v : null;

/** Sonar's severities, older (`BLOCKER` … `INFO`) and newer impact ones (`HIGH` … `LOW`). */
const SEVERITY: Record<string, SecuritySeverity> = {
  BLOCKER: "critical",
  CRITICAL: "high",
  HIGH: "high",
  MAJOR: "medium",
  MEDIUM: "medium",
  MINOR: "low",
  LOW: "low",
  INFO: "info",
};
const ORDER: SecuritySeverity[] = ["critical", "high", "medium", "low", "info"];

/** The issue's severity: the most severe of its impacts (newer servers) and its severity. */
export function sonarSeverity(issue: Raw): SecuritySeverity {
  const all = [str(issue.severity), ...arr(issue.impacts).map((i) => str(obj(i).severity))]
    .map((s) => (s ? SEVERITY[s.toUpperCase()] : undefined))
    .filter((s): s is SecuritySeverity => s !== undefined);
  return all.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))[0] ?? "medium";
}

/** One issue of `api/issues/search` as a finding; null when it has no key. */
export function sonarFinding(
  item: unknown,
  link: SonarKey,
  serverUrl: string,
): SecurityFinding | null {
  const i = obj(item);
  const key = str(i.key);
  if (!key) return null;
  const rule = str(i.rule);
  const type = str(i.type);
  const q = new URLSearchParams({ id: link.key, open: key });
  return {
    source: "sonar",
    id: key,
    title: str(i.message) ?? rule ?? "Sonar issue",
    severity: sonarSeverity(i),
    kind: "code",
    package: null,
    fix: null,
    refs: [rule, type?.toLowerCase().replace(/_/g, " ")].filter((r): r is string => Boolean(r)),
    file: fileOf(i.component, link),
    line: int(i.line) ?? int(obj(i.textRange).startLine),
    url: `${serverUrl}/project/issues?${q}`,
    where: link.path ? `${link.key} (${link.path})` : link.key,
    introducedAt: str(i.creationDate),
  };
}

/** Sonar's largest page of issues. */
const PAGE = 500;

/**
 * The open issues of the Sonar projects on their main branch, most severe first per project,
 * read page by page up to `SONAR_FINDINGS_MAX`, so the next ones to fix are there when the most
 * severe are all being fixed.
 */
export async function sonarFindings(
  fetch: FetchLike,
  target: SonarTarget,
  keys: readonly SonarKey[],
): Promise<{ findings: SecurityFinding[]; more: boolean }> {
  const reads = await Promise.all(
    keys.map(async (link) => {
      const findings: SecurityFinding[] = [];
      let total = 0;
      for (let page = 1; findings.length < SONAR_FINDINGS_MAX; page++) {
        // No branch: Sonar answers for the main branch.
        const query = sonarQuery(target, null, {
          componentKeys: link.key,
          resolved: "false",
          ps: String(PAGE),
          p: String(page),
          s: "SEVERITY",
          asc: "false",
        });
        const body = obj(await sonarGet(fetch, target, `/api/issues/search?${query}`));
        const got = arr(body.issues);
        findings.push(...got.flatMap((i) => sonarFinding(i, link, target.url) ?? []));
        total = int(obj(body.paging).total) ?? int(body.total) ?? findings.length;
        if (got.length < PAGE || page * PAGE >= total) break;
      }
      return { findings: findings.slice(0, SONAR_FINDINGS_MAX), total };
    }),
  );
  const findings = reads.flatMap((r) => r.findings);
  return { findings, more: reads.some((r) => r.total > r.findings.length) };
}
