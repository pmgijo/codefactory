import {
  compareSeverity,
  type Project,
  SECURITY_SOURCE_NAMES,
  type SecurityFinding,
  type SecurityReport,
  SecuritySeverity,
  SecuritySource,
  securityFindingLine,
  severityAtLeast,
} from "@codefactory/contracts";
import { z } from "zod";
import { defineTool } from "../../define";

export interface SecurityIssuesFilter {
  sources?: readonly SecuritySource[];
  minSeverity?: SecuritySeverity;
  /** Repository-relative files or folders; a finding matches when it is in one of them. */
  paths?: readonly string[];
  /** The files a pull request changes; a finding matches when it is in one of them. */
  pr?: { number: number; files: readonly string[] };
  limit: number;
}

const clean = (p: string) =>
  p
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.?\//, "")
    .replace(/\/+$/, "");

/** Whether a finding is in one of `paths`: its file, else where the source found it. */
function inPaths(f: SecurityFinding, paths: readonly string[]): boolean {
  const at = clean(f.file ?? f.where ?? "");
  if (!at) return false;
  return paths.some((p) => at === p || at.startsWith(`${p}/`));
}

function sourceLine(s: SecurityReport["sources"][number]): string {
  const name = SECURITY_SOURCE_NAMES[s.source];
  switch (s.state) {
    case "unconfigured":
      return `${name}: not set up in CodeFactory's settings`;
    case "unlinked":
      return `${name}: this project isn't linked to it`;
    case "error":
      return `${name}: couldn't be read: ${s.error ?? "unknown error"}`;
    case "ok":
      return `${name}: ${s.total} open${s.error ? ` (${s.error})` : ""}`;
  }
}

/**
 * A project's security report as text for an agent: each source's state, then the findings that
 * pass `filter`, most severe first, one per line. Pure.
 */
export function securityIssuesText(report: SecurityReport, filter: SecurityIssuesFilter): string {
  const sources = report.sources.filter(
    (s) => !filter.sources?.length || filter.sources.includes(s.source),
  );
  const paths = (filter.paths ?? []).map(clean).filter(Boolean);
  const prFiles = filter.pr ? filter.pr.files.map(clean).filter(Boolean) : null;
  const matching = sources
    .flatMap((s) => s.findings)
    .filter((f) => !filter.minSeverity || severityAtLeast(f.severity, filter.minSeverity))
    .filter((f) => paths.length === 0 || inPaths(f, paths))
    .filter((f) => !prFiles || inPaths(f, prFiles))
    .sort((a, b) => compareSeverity(a.severity, b.severity));
  const shown = matching.slice(0, filter.limit);
  const lines = [
    "Open issues on the repository's default branch, as CodeFactory's Security tab reads them:",
    ...sources.map((s) => `- ${sourceLine(s)}`),
    ...(filter.pr
      ? [
          `Kept to the ${prFiles?.length ?? 0} files pull request #${filter.pr.number} changes: issues already on the default branch in those files (or their manifests), not ones the pull request adds.`,
        ]
      : []),
    "",
    shown.length === 0
      ? "No open issues match."
      : `${matching.length} ${matching.length === 1 ? "issue matches" : "issues match"}${matching.length > shown.length ? `, showing the ${shown.length} most severe` : ""}:`,
    ...shown.map((f) => `- ${securityFindingLine(f)}${f.url ? ` <${f.url}>` : ""}`),
  ];
  if (sources.some((s) => s.state === "ok" && s.total > s.findings.length)) {
    lines.push(
      "",
      "Some sources have more issues than CodeFactory reads at once, so filters only see the most severe ones.",
    );
  }
  return lines.join("\n");
}

/** Whether the project is linked to Snyk, Wiz or Sonar. */
function hasSecuritySource(project: Project): boolean {
  return Boolean(project.security?.snyk || project.security?.wiz || project.sonar);
}

/** `list_security_issues` (`docs/security-issues.md`): the Security tab's findings, for agents. */
export const listSecurityIssuesTool = defineTool({
  name: "list_security_issues",
  description:
    "List the open issues Snyk, SonarQube and Wiz report for this project's repository (default branch): severity, kind, package or file:line, rule/CVE IDs and the suggested fix. CodeFactory reads them on your behalf with its own credentials; don't call those services yourself. Filter by `sources`, `minSeverity`, `paths` (repository-relative files or folders) and `pr` (only the files that pull request changes: the existing issues in code you touch). This doesn't show issues a pull request adds: for those use `get_sonar_report` and `get_snyk_pr_report`.",
  roles: ["agent", "pm"],
  scope: "project",
  isAvailable: (services, caller) => {
    if (!caller) return true;
    if (!caller.projectId) return false;
    try {
      return hasSecuritySource(services.projects.get(caller.projectId));
    } catch {
      return false;
    }
  },
  input: z.object({
    sources: z.array(SecuritySource).optional().describe("Sources to include; default: all"),
    minSeverity: SecuritySeverity.optional().describe("Only this severity or above"),
    paths: z
      .array(z.string().trim().min(1))
      .max(50)
      .optional()
      .describe("Repository-relative files or folders to keep issues for"),
    pr: z
      .int()
      .positive()
      .optional()
      .describe("Keep only issues in the files this pull request changes"),
    limit: z.int().min(1).max(200).default(50).describe("Most findings to list"),
    fresh: z
      .boolean()
      .optional()
      .describe("Read the sources again instead of reusing a report up to 5 minutes old"),
  }),
  handler: async (input, { services, projectId }) => {
    const [report, files] = await Promise.all([
      services.security.report(projectId, { fresh: input.fresh }),
      input.pr ? services.github.prChangedPaths(projectId, input.pr) : Promise.resolve(null),
    ]);
    return securityIssuesText(report, {
      ...input,
      pr: input.pr && files ? { number: input.pr, files } : undefined,
    });
  },
});
