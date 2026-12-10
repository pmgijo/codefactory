import type { GitHubRepo } from "@codefactory/contracts";
import type { GithubClient } from "./client";

/**
 * What a scanning tool reports on a pull request through GitHub, for tools (Snyk and the like)
 * whose own APIs only describe monitored branches: its check runs (summary and annotations), its
 * commit statuses and its code scanning alerts on the PR's merge ref. Read-only, with the GitHub
 * credentials CodeFactory already holds.
 */

/** A file:line finding from an annotation or a code scanning alert. */
export interface CheckFinding {
  severity: string | null;
  title: string;
  message: string;
  file: string | null;
  line: number | null;
  rule: string | null;
  url: string | null;
}

export interface CheckRunReport {
  name: string;
  status: string;
  conclusion: string | null;
  url: string | null;
  title: string | null;
  summary: string | null;
  text: string | null;
  annotations: CheckFinding[];
  annotationsTotal: number;
}

export interface CommitStatusReport {
  context: string;
  state: string;
  description: string | null;
  url: string | null;
}

export interface CheckFindingsReport {
  number: number;
  headSha: string;
  checkRuns: CheckRunReport[];
  statuses: CommitStatusReport[];
  /** Open code scanning alerts from a matching tool on the PR; null when they couldn't be read. */
  alerts: CheckFinding[] | null;
  alertsError: string | null;
}

/** Annotations read per check run. */
const ANNOTATIONS_MAX = 100;
const ALERTS_MAX = 200;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The PR's head commit, and every check run, status and code scanning alert `match` accepts. */
export async function readCheckFindings(
  client: GithubClient,
  repo: GitHubRepo,
  number: number,
  match: (name: string) => boolean,
): Promise<CheckFindingsReport> {
  const { owner, repo: name } = repo;
  return client.run(async (octokit) => {
    const { data: pr } = await octokit.rest.pulls.get({ owner, repo: name, pull_number: number });
    const ref = pr.head.sha;
    const [runs, combined] = await Promise.all([
      octokit.paginate(octokit.rest.checks.listForRef, { owner, repo: name, ref, per_page: 100 }),
      octokit.rest.repos.getCombinedStatusForRef({ owner, repo: name, ref, per_page: 100 }),
    ]);
    const checkRuns = await Promise.all(
      runs
        .filter((r) => match(r.name) || match(r.app?.slug ?? "") || match(r.app?.name ?? ""))
        .map(async (r): Promise<CheckRunReport> => {
          const total = r.output.annotations_count ?? 0;
          const annotations =
            total > 0
              ? (
                  await octokit.rest.checks.listAnnotations({
                    owner,
                    repo: name,
                    check_run_id: r.id,
                    per_page: ANNOTATIONS_MAX,
                  })
                ).data
              : [];
          return {
            name: r.name,
            status: r.status,
            conclusion: r.conclusion ?? null,
            url: r.html_url ?? r.details_url ?? null,
            title: r.output.title ?? null,
            summary: r.output.summary ?? null,
            text: r.output.text ?? null,
            annotations: annotations.map((a) => ({
              severity: a.annotation_level ?? null,
              title: a.title ?? "",
              message: a.message ?? "",
              file: a.path || null,
              line: a.start_line ?? null,
              rule: null,
              url: a.blob_href || null,
            })),
            annotationsTotal: total,
          };
        }),
    );
    const statuses = combined.data.statuses
      .filter((s) => match(s.context))
      .map((s) => ({
        context: s.context,
        state: s.state,
        description: s.description ?? null,
        url: s.target_url ?? null,
      }));
    let alerts: CheckFinding[] | null = null;
    let alertsError: string | null = null;
    try {
      const raw = await octokit.paginate(
        octokit.rest.codeScanning.listAlertsForRepo,
        { owner, repo: name, ref: `refs/pull/${number}/merge`, state: "open", per_page: 100 },
        (res, done) => {
          if (res.data.length >= ALERTS_MAX) done();
          return res.data;
        },
      );
      alerts = raw
        .filter((a) => match(a.tool.name ?? ""))
        .slice(0, ALERTS_MAX)
        .map((a) => ({
          severity: a.rule.security_severity_level ?? a.rule.severity ?? null,
          title: a.rule.description ?? a.rule.name ?? "",
          message: a.most_recent_instance?.message?.text ?? "",
          file: a.most_recent_instance?.location?.path ?? null,
          line: a.most_recent_instance?.location?.start_line ?? null,
          rule: a.rule.id ?? null,
          url: a.html_url,
        }));
    } catch (error) {
      // No code scanning on the repository (or no access to it) is common; the rest still holds.
      alertsError = message(error);
    }
    return { number, headSha: ref, checkRuns, statuses, alerts, alertsError };
  });
}

const where = (f: CheckFinding) =>
  f.file ? `${f.file}${f.line ? `:${f.line}` : ""}` : "(no file)";
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The report as text for an agent, at most `max` characters. */
export function checkFindingsText(report: CheckFindingsReport, tool: string, max = 12_000): string {
  const lines: string[] = [
    `${tool} on pull request #${report.number} (head ${report.headSha.slice(0, 9)}), as reported to GitHub:`,
  ];
  for (const r of report.checkRuns) {
    lines.push(
      `Check run "${r.name}": ${r.status === "completed" ? (r.conclusion ?? "completed") : r.status}${r.url ? ` <${r.url}>` : ""}`,
    );
    if (r.title) lines.push(`  ${clip(r.title, 300)}`);
    for (const part of [r.summary, r.text]) {
      if (part?.trim())
        lines.push(
          ...clip(part.trim(), 4000)
            .split("\n")
            .map((l) => `  ${l}`),
        );
    }
    for (const a of r.annotations) {
      lines.push(
        `  - ${where(a)}${a.severity ? ` [${a.severity}]` : ""}: ${clip([a.title, a.message].filter(Boolean).join(": ").replace(/\s+/g, " "), 500)}`,
      );
    }
    if (r.annotationsTotal > r.annotations.length) {
      lines.push(`  - …and ${r.annotationsTotal - r.annotations.length} more annotations`);
    }
  }
  for (const s of report.statuses) {
    lines.push(
      `Status "${s.context}": ${s.state}${s.description ? `: ${s.description}` : ""}${s.url ? ` <${s.url}>` : ""}`,
    );
  }
  if (report.alerts && report.alerts.length > 0) {
    lines.push(`Open code scanning alerts on the pull request (${report.alerts.length}):`);
    for (const a of report.alerts) {
      lines.push(
        `  - ${where(a)}${a.rule ? ` ${a.rule}` : ""}${a.severity ? ` [${a.severity}]` : ""}: ${clip(`${a.title}${a.message ? `: ${a.message}` : ""}`.replace(/\s+/g, " "), 500)}`,
      );
    }
  }
  const failed =
    report.checkRuns.some(
      (r) => r.conclusion === "failure" || r.conclusion === "action_required",
    ) || report.statuses.some((s) => s.state === "failure" || s.state === "error");
  const detailed =
    report.checkRuns.some((r) => r.annotations.length > 0) || !!report.alerts?.length;
  if (lines.length === 1) {
    lines.push(
      `No ${tool} check run, status or code scanning alert on this commit. The scan may not have started yet, or ${tool} doesn't test pull requests in this repository.`,
    );
  } else if (failed && !detailed) {
    lines.push(
      `${tool} gave no file-level details through GitHub: the summary above is all it reported here, and its page (the link) lists the issues.`,
    );
  }
  const text = lines.join("\n");
  return text.length > max ? `${text.slice(0, max - 20)}\n…(cut short)` : text;
}
