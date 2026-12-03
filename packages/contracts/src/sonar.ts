import { z } from "zod";

/**
 * SonarQube as a source of CI details (`docs/sonar.md`). A Sonar check that fails on a pull
 * request says only "failed" on GitHub; the details live on the Sonar server. CodeFactory reads
 * them with the person's token, from the server, and shows them in the PR panel and hands them to
 * the agent that owns the pull request. Nothing is written to Sonar.
 *
 * - The connection is CodeFactory's (`settings.sonar`): the server's address and, for SonarCloud,
 *   the organization. The token is in the OS keychain (`SecretKey` `sonar.token`), never sent to
 *   agents or the browser.
 * - Each project links its Sonar project keys (`Project.sonar`): one for the repository, or one
 *   per folder in a monorepo.
 */

/** SonarCloud's address: it needs an organization on every call. */
export const SONARCLOUD_URL = "https://sonarcloud.io";

/** Most project keys a project links (a monorepo with an app per key). */
export const SONAR_KEYS_MAX = 100;
/** Most issues (and hotspots) kept per Sonar project in a report. */
export const SONAR_ISSUES_MAX = 100;

/** An http(s) address, or empty when none is set. */
const SonarUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => value === "" || /^https?:\/\/[^\s/]+/i.test(value), {
    message: "Enter an address that starts with http:// or https://",
  })
  .transform((value) => value.replace(/\/+$/, ""));

/**
 * `settings.sonar`: where the Sonar server is. The token is not here: it lives in the OS keychain
 * (`SecretKey` `sonar.token`).
 */
export const SonarSettings = z.object({
  /** The server's address, such as `https://sonar.acme.com` or `https://sonarcloud.io`. Empty: off. */
  url: SonarUrl.default(""),
  /** The organization, for SonarCloud only; empty elsewhere. */
  organization: z
    .string()
    .trim()
    .max(200)
    .regex(/^[A-Za-z0-9_.-]*$/, "An organization key, such as acme")
    .default(""),
});
export type SonarSettings = z.infer<typeof SonarSettings>;

/** True when `url` is SonarCloud, which needs `organization`. */
export function isSonarCloud(url: string): boolean {
  return /^https?:\/\/(www\.)?sonarcloud\.io$/i.test(url.replace(/\/+$/, ""));
}

/** A Sonar project key, such as `acme_offer-api` or `com.acme:offer-api`. */
export const SonarProjectKey = z
  .string()
  .trim()
  .min(1)
  .max(400)
  .regex(/^[A-Za-z0-9_.:-]+$/, "A project key: letters, digits, - _ . and :");

/** A folder of the repository, `/`-separated with no leading or trailing slash; "" is the root. */
const SonarFolder = z
  .string()
  .trim()
  .max(400)
  .transform((p) => p.replace(/\\/g, "/").replace(/^\.?\/+|\/+$/g, ""))
  .refine((p) => !p.split("/").includes(".."), "A folder inside the repository");

/** One Sonar project of the repository: its key and the folder it analyses. */
export const SonarKey = z.object({
  /** The folder the Sonar project covers ("" for the whole repository). */
  path: SonarFolder.default(""),
  key: SonarProjectKey,
});
export type SonarKey = z.infer<typeof SonarKey>;

/** How the CI analyses: each pull request on its own (the usual), or only branches. */
export const SonarAnalysis = z.enum(["pullRequest", "branch"]);
export type SonarAnalysis = z.infer<typeof SonarAnalysis>;

/** A project's Sonar projects (`Project.sonar`). */
export const SonarLink = z.object({
  keys: z.array(SonarKey).min(1).max(SONAR_KEYS_MAX),
  /**
   * The GitHub check that reports Sonar's quality gate, matched ignoring case as part of the name
   * (`SonarQube Code Analysis`). Empty: any check whose name says "sonar".
   */
  checkName: z
    .string()
    .trim()
    .max(200)
    .regex(/^[^\r\n]*$/, "Use a single line")
    .default(""),
  analysis: SonarAnalysis.default("pullRequest"),
});
export type SonarLink = z.infer<typeof SonarLink>;
export type SonarLinkInit = z.input<typeof SonarLink>;

/** True when the GitHub check `name` is the link's Sonar check. */
export function isSonarCheck(link: Pick<SonarLink, "checkName">, name: string): boolean {
  const want = link.checkName.trim().toLowerCase();
  return name.toLowerCase().includes(want || "sonar");
}

/** Whether CodeFactory can reach Sonar: set up, and what the server said. */
export const SonarConnection = z.object({
  /** `unconfigured`: no address or no token; `error`: the server refused or couldn't be reached. */
  state: z.enum(["unconfigured", "connected", "error"]),
  url: z.string(),
  /** The token is stored in the keychain. */
  hasToken: z.boolean(),
  /** The server's version, such as `10.7.0.96327`; null when unknown. */
  version: z.string().nullable(),
  /** Who the token belongs to; null when unknown. */
  user: z.string().nullable(),
  error: z.string().nullable(),
});
export type SonarConnection = z.infer<typeof SonarConnection>;

/** One condition of a quality gate, as Sonar evaluated it. */
export const SonarCondition = z.object({
  /** The metric, such as `new_coverage` or `new_violations`. */
  metric: z.string(),
  status: z.enum(["OK", "WARN", "ERROR", "NONE"]),
  comparator: z.string().nullable(),
  threshold: z.string().nullable(),
  actual: z.string().nullable(),
});
export type SonarCondition = z.infer<typeof SonarCondition>;

/** An issue Sonar found: a bug, vulnerability or code smell. */
export const SonarIssue = z.object({
  key: z.string(),
  rule: z.string(),
  /** Sonar's severity (`BLOCKER` … `INFO`, or `HIGH` … `LOW` in newer servers). */
  severity: z.string().nullable(),
  /** `BUG`, `VULNERABILITY` or `CODE_SMELL`; null when the server gives none. */
  type: z.string().nullable(),
  message: z.string(),
  /** The file, relative to the repository root; null for an issue on the project. */
  file: z.string().nullable(),
  line: z.number().int().nullable(),
});
export type SonarIssue = z.infer<typeof SonarIssue>;

/** A security hotspot still to review. */
export const SonarHotspot = z.object({
  key: z.string(),
  rule: z.string().nullable(),
  /** `HIGH`, `MEDIUM` or `LOW`. */
  probability: z.string().nullable(),
  message: z.string(),
  file: z.string().nullable(),
  line: z.number().int().nullable(),
});
export type SonarHotspot = z.infer<typeof SonarHotspot>;

/** What Sonar says about one of the project's Sonar projects for a pull request or branch. */
export const SonarProjectReport = z.object({
  key: z.string(),
  path: z.string(),
  /** The quality gate; null when Sonar has no analysis of it (the PR didn't touch it). */
  gate: z.enum(["OK", "WARN", "ERROR", "NONE"]).nullable(),
  /** The gate's conditions that aren't OK. */
  conditions: z.array(SonarCondition),
  /** Open issues, at most `SONAR_ISSUES_MAX`; `issuesTotal` counts them all. */
  issues: z.array(SonarIssue),
  issuesTotal: z.number().int(),
  /** Hotspots to review, at most `SONAR_ISSUES_MAX`; `hotspotsTotal` counts them all. */
  hotspots: z.array(SonarHotspot),
  hotspotsTotal: z.number().int(),
  /** The page on the Sonar server. */
  url: z.string(),
  /** Why this one couldn't be read; null when it was. */
  error: z.string().nullable(),
});
export type SonarProjectReport = z.infer<typeof SonarProjectReport>;

/** `GET /api/projects/:id/sonar/pr/:number`: Sonar's details for a pull request. */
export const SonarReport = z.object({
  /** The pull request (or, with `analysis: "branch"`, the branch) the report is about. */
  pullRequest: z.number().int().nullable(),
  branch: z.string().nullable(),
  fetchedAt: z.iso.datetime(),
  /** Only the Sonar projects with an analysis for it; a failing gate first. */
  projects: z.array(SonarProjectReport),
});
export type SonarReport = z.infer<typeof SonarReport>;

/** `POST /api/projects/:id/sonar/detect`: the project keys found in the repository's files. */
export const SonarDetectResponse = z.object({
  keys: z.array(SonarKey.extend({ source: z.string() })),
});
export type SonarDetectResponse = z.infer<typeof SonarDetectResponse>;

/** The report's projects whose gate failed, or that have open issues or hotspots. */
export function sonarProblems(report: SonarReport): SonarProjectReport[] {
  return report.projects.filter(
    (p) => p.gate === "ERROR" || p.issuesTotal > 0 || p.hotspotsTotal > 0,
  );
}

const where = (x: { file: string | null; line: number | null }) =>
  x.file ? `${x.file}${x.line ? `:${x.line}` : ""}` : "(project)";

/**
 * The report as plain text for the agent that owns the pull request: each failing gate's
 * conditions, then its issues and hotspots with file, line, rule and message. At most `max`
 * characters; null when there is nothing to fix.
 */
export function sonarReportText(report: SonarReport, max = 6000): string | null {
  const problems = sonarProblems(report);
  if (problems.length === 0) return null;
  const lines: string[] = [];
  for (const p of problems) {
    lines.push(
      `Sonar project ${p.key}${p.path ? ` (${p.path}/)` : ""}: quality gate ${p.gate ?? "unknown"}`,
    );
    for (const c of p.conditions) {
      const limit = c.threshold !== null ? `, threshold ${c.comparator ?? ""} ${c.threshold}` : "";
      lines.push(`  - condition ${c.metric}: ${c.actual ?? "?"}${limit} (${c.status})`);
    }
    for (const i of p.issues) {
      lines.push(`  - ${where(i)} ${i.rule}${i.severity ? ` [${i.severity}]` : ""}: ${i.message}`);
    }
    if (p.issuesTotal > p.issues.length) {
      lines.push(`  - …and ${p.issuesTotal - p.issues.length} more issues (${p.url})`);
    }
    for (const h of p.hotspots) {
      lines.push(
        `  - hotspot ${where(h)}${h.rule ? ` ${h.rule}` : ""}${h.probability ? ` [${h.probability}]` : ""}: ${h.message}`,
      );
    }
    if (p.hotspotsTotal > p.hotspots.length) {
      lines.push(`  - …and ${p.hotspotsTotal - p.hotspots.length} more hotspots (${p.url})`);
    }
  }
  const text = lines.join("\n");
  return text.length > max ? `${text.slice(0, max - 20)}\n  - …(cut short)` : text;
}
