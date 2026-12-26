import { z } from "zod";
import { AutonomyLevel, GitHubPrRef, Id, ProviderId, ReasoningEffort, Timestamp } from "./common";

/**
 * Snyk, Wiz and SonarQube as sources of issues to fix (`docs/security-issues.md`). A company runs
 * its Snyk organization, its Wiz tenant and its Sonar server on its own repositories; CodeFactory
 * connects to them with a service token, lists the open issues each one reports for a project's
 * repository, and hands the ones a person picks (or an automation picks, a batch at a time) to an
 * agent session to fix. Nothing is written to those tools, and nothing is scanned on this machine.
 *
 * - The connections are CodeFactory's (`settings.snyk`, `settings.wiz`, `settings.sonar`). The
 *   Snyk token, the Wiz client secret and the Sonar token are in the OS keychain, never sent to
 *   agents or the browser.
 * - Each project links what it is in each tool: its Snyk targets and its repository (and
 *   optionally Wiz project) in Wiz (`Project.security`), and its Sonar projects (`Project.sonar`).
 *   Sonar's open issues are read on the main branch.
 */

/** Where an issue comes from. */
export const SecuritySource = z.enum(["snyk", "wiz", "sonar"]);
export type SecuritySource = z.infer<typeof SecuritySource>;

/** The display name of each source. */
export const SECURITY_SOURCE_NAMES: Record<SecuritySource, string> = {
  snyk: "Snyk",
  wiz: "Wiz",
  sonar: "SonarQube",
};

/** An issue's severity, most severe first. */
export const SecuritySeverity = z.enum(["critical", "high", "medium", "low", "info"]);
export type SecuritySeverity = z.infer<typeof SecuritySeverity>;

const SEVERITY_RANK: Record<SecuritySeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

/** True when `severity` is `min` or more severe. */
export function severityAtLeast(severity: SecuritySeverity, min: SecuritySeverity): boolean {
  return SEVERITY_RANK[severity] <= SEVERITY_RANK[min];
}

/** Compare two severities, most severe first (for `sort`). */
export function compareSeverity(a: SecuritySeverity, b: SecuritySeverity): number {
  return SEVERITY_RANK[a] - SEVERITY_RANK[b];
}

/** Most findings a report keeps per source; `total` counts them all. */
export const SECURITY_FINDINGS_MAX = 500;
/**
 * Most issues a report keeps from SonarQube, read page by page, so the next ones to fix are
 * there when the most severe are all being fixed. Sonar's search stops at 10,000 anyway.
 */
export const SONAR_FINDINGS_MAX = 6_000;
/** Most findings one fix session takes on. */
export const SECURITY_FIX_MAX = 100;
/**
 * How long a batch an automation handed to a session stays claimed: later runs pick other
 * findings meanwhile, since the sources mark a fix resolved only after the pull request is
 * merged and the default branch is scanned again.
 */
export const SECURITY_CLAIM_DAYS = 14;

// ---------------------------------------------------------------- connections

/** Snyk's regions and their API hosts (each token works in its own region only). */
export const SNYK_REGIONS = {
  us: "https://api.snyk.io",
  us2: "https://api.us.snyk.io",
  eu: "https://api.eu.snyk.io",
  au: "https://api.au.snyk.io",
} as const;
export const SnykRegion = z.enum(["us", "us2", "eu", "au"]);
export type SnykRegion = z.infer<typeof SnykRegion>;

/** Snyk's web app for each region, for links to a project. */
export const SNYK_APP_URLS: Record<SnykRegion, string> = {
  us: "https://app.snyk.io",
  us2: "https://app.us.snyk.io",
  eu: "https://app.eu.snyk.io",
  au: "https://app.au.snyk.io",
};

const Uuid = z
  .string()
  .trim()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    "A Snyk ID, such as 3f9c…-…",
  );

/**
 * `settings.snyk`: the Snyk organization CodeFactory reads. The token is not here: it lives in
 * the OS keychain (`SecretKey` `snyk.token`).
 */
export const SnykSettings = z.object({
  region: SnykRegion.default("us"),
  /** The organization's ID (Snyk › Settings › General). Empty: off. */
  orgId: z.union([z.literal(""), Uuid]).default(""),
});
export type SnykSettings = z.infer<typeof SnykSettings>;

/** An https address, or empty when none is set. */
const HttpsUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => value === "" || /^https:\/\/[^\s/]+/i.test(value), {
    message: "Enter an address that starts with https://",
  })
  .transform((value) => value.replace(/\/+$/, ""));

/** Wiz's token endpoint for commercial tenants. */
export const WIZ_AUTH_URL = "https://auth.app.wiz.io/oauth/token";

/**
 * `settings.wiz`: the Wiz tenant CodeFactory reads, with a service account's client ID. The
 * client secret is not here: it lives in the OS keychain (`SecretKey` `wiz.clientSecret`).
 */
export const WizSettings = z.object({
  /** The tenant's GraphQL endpoint, such as `https://api.us17.app.wiz.io/graphql`. Empty: off. */
  apiUrl: HttpsUrl.default(""),
  /** The token endpoint (`WIZ_AUTH_URL` unless the tenant is a government one). */
  authUrl: HttpsUrl.default(WIZ_AUTH_URL),
  /** The service account's client ID. */
  clientId: z
    .string()
    .trim()
    .max(200)
    .regex(/^[A-Za-z0-9_.-]*$/, "A client ID: letters, digits, - _ and .")
    .default(""),
});
export type WizSettings = z.infer<typeof WizSettings>;

/** Whether CodeFactory can read a source: set up, and what the source said. */
export const SecurityConnection = z.object({
  source: SecuritySource,
  /** `unconfigured`: a setting or the secret is missing; `error`: refused or unreachable. */
  state: z.enum(["unconfigured", "connected", "error"]),
  /** The secret is stored in the keychain. */
  hasSecret: z.boolean(),
  /** Who the credentials belong to; null when unknown. */
  user: z.string().nullable(),
  error: z.string().nullable(),
});
export type SecurityConnection = z.infer<typeof SecurityConnection>;

/** `GET /api/security`: both connections. */
export const SecurityStatusResponse = z.object({ connections: z.array(SecurityConnection) });
export type SecurityStatusResponse = z.infer<typeof SecurityStatusResponse>;

// ---------------------------------------------------------------- project links

/** A Snyk target: a repository Snyk monitors, holding a project per manifest or code scan. */
export const SnykTarget = z.object({
  id: Uuid,
  /** Its name in Snyk, such as `acme/offer-api`. */
  name: z.string().trim().min(1).max(400),
});
export type SnykTarget = z.infer<typeof SnykTarget>;

/** A GitHub-style `owner/repo` name. */
const RepoName = z
  .string()
  .trim()
  .min(1)
  .max(400)
  .regex(/^[^\s/]+(\/[^\s/]+)+$/, "The repository as owner/name");

/** A project's place in each tool (`Project.security`). */
export const SecurityLink = z.object({
  /** The Snyk targets of the repository (usually one). Absent: not read from Snyk. */
  snyk: z.object({ targets: z.array(SnykTarget).min(1).max(20) }).optional(),
  /** The repository in Wiz. Absent: not read from Wiz. */
  wiz: z
    .object({
      /** The repository as Wiz names it, `owner/repo`. */
      repository: RepoName,
      /** A Wiz project that holds it, to narrow the search; empty: any. */
      projectId: z
        .string()
        .trim()
        .max(100)
        .regex(/^[A-Za-z0-9-]*$/, "A Wiz project ID")
        .default(""),
    })
    .optional(),
});
export type SecurityLink = z.infer<typeof SecurityLink>;
export type SecurityLinkInit = z.input<typeof SecurityLink>;

/** `GET /api/projects/:id/security/snyk-targets`: the Snyk targets that look like the repository. */
export const SnykTargetsResponse = z.object({
  targets: z.array(SnykTarget.extend({ url: z.string().nullable() })),
});
export type SnykTargetsResponse = z.infer<typeof SnykTargetsResponse>;

// ---------------------------------------------------------------- findings

/** What kind of problem an issue is. */
export const SecurityFindingKind = z.enum([
  "dependency",
  "code",
  "secret",
  "iac",
  "license",
  "other",
]);
export type SecurityFindingKind = z.infer<typeof SecurityFindingKind>;

/** One open issue a source reports for the repository. */
export const SecurityFinding = z.object({
  source: SecuritySource,
  /** The source's own ID for it, unique within the source. */
  id: z.string().min(1).max(400),
  title: z.string(),
  severity: SecuritySeverity,
  kind: SecurityFindingKind,
  /** The vulnerable package, for a dependency issue. */
  package: z.object({ name: z.string(), version: z.string().nullable() }).nullable(),
  /** How to fix it, when the source says (`Upgrade to 4.17.21`). */
  fix: z.string().nullable(),
  /** CVE, CWE and rule IDs. */
  refs: z.array(z.string()),
  /** The file, relative to the repository root, and line; null when the source gives none. */
  file: z.string().nullable(),
  line: z.number().int().nullable(),
  /** Its page (the source's or an advisory's); null when unknown. */
  url: z.string().nullable(),
  /** Where it was found in the source, such as the Snyk project `package.json`. */
  where: z.string().nullable(),
  introducedAt: z.string().nullable(),
});
export type SecurityFinding = z.infer<typeof SecurityFinding>;

/** One source's part of a report. */
export const SecuritySourceReport = z.object({
  source: SecuritySource,
  /** `unconfigured`: the connection isn't set up; `unlinked`: the project isn't linked to it. */
  state: z.enum(["ok", "error", "unlinked", "unconfigured"]),
  error: z.string().nullable(),
  /** Open issues, most severe first, at most `SECURITY_FINDINGS_MAX` (`SONAR_FINDINGS_MAX` for SonarQube). */
  findings: z.array(SecurityFinding),
  /** All open issues it reported. */
  total: z.number().int(),
});
export type SecuritySourceReport = z.infer<typeof SecuritySourceReport>;

/** `GET /api/projects/:id/security`: the open issues Snyk, Wiz and SonarQube report for the project. */
export const SecurityReport = z.object({
  fetchedAt: z.iso.datetime(),
  sources: z.array(SecuritySourceReport),
});
export type SecurityReport = z.infer<typeof SecurityReport>;

/** A finding, by source and ID. */
export const SecurityFindingRef = z.object({ source: SecuritySource, id: z.string().min(1) });
export type SecurityFindingRef = z.infer<typeof SecurityFindingRef>;

/**
 * What holds a finding so nothing else takes it (`docs/security-issues.md`): a factory batch, a
 * "Fix security issues" automation run, or a session started with "Fix with a session".
 */
export const SecurityClaimHolder = z.enum(["factory", "automation", "session"]);
export type SecurityClaimHolder = z.infer<typeof SecurityClaimHolder>;

/**
 * Where a fix of a finding stands: `working` (being built), `pr_open`, `merged` (waiting for the
 * tool's next scan to resolve it), `failed`, or `left` (a factory batch's builder left it on
 * purpose: a false positive, no fixed version yet; `FactoryItem.findingResults`). Merged and
 * failed claims hold for `SECURITY_CLAIM_DAYS`. Left never stops a person fixing it.
 */
export const SecurityClaimState = z.enum(["working", "pr_open", "merged", "failed", "left"]);
export type SecurityClaimState = z.infer<typeof SecurityClaimState>;

/** One finding held by one fix; a finding can't be taken again while any claim holds it. */
export const SecurityFindingClaim = z.object({
  source: SecuritySource,
  id: z.string().min(1),
  holder: SecurityClaimHolder,
  state: SecurityClaimState,
  /** The factory item, automation run or session that holds it. */
  holderId: z.string().min(1),
  /** The session fixing it, when one is known. */
  sessionId: z.string().nullable(),
  /** What the fix is called: the batch's, run's or session's title. */
  title: z.string(),
  pr: GitHubPrRef.nullable(),
  /** When the claim last changed. */
  at: Timestamp,
});
export type SecurityFindingClaim = z.infer<typeof SecurityFindingClaim>;

/** `GET /api/projects/:id/security/claims`: every finding a fix holds, newest first. */
export const SecurityClaimsResponse = z.object({ claims: z.array(SecurityFindingClaim) });
export type SecurityClaimsResponse = z.infer<typeof SecurityClaimsResponse>;

/** `POST /api/projects/:id/security/fix`: start a session that fixes the chosen findings. */
export const SecurityFixRequest = z.object({
  findings: z.array(SecurityFindingRef).min(1).max(SECURITY_FIX_MAX),
  /** Extra guidance for the agent. */
  instructions: z.string().trim().max(4000).optional(),
  provider: ProviderId.optional(),
  model: z.string().optional(),
});
export type SecurityFixRequest = z.infer<typeof SecurityFixRequest>;

export const SecurityFixResponse = z.object({ sessionId: Id });
export type SecurityFixResponse = z.infer<typeof SecurityFixResponse>;

/**
 * `POST /api/projects/:id/security/reset`, the Security tab's **Reset**: every factory batch,
 * automation run and fix session that holds findings with no open pull request and no session at
 * work lets go of them, so they can be fixed again. How many of those let go (`batches`), and how
 * many findings they held.
 */
export const SecurityResetResponse = z.object({
  batches: z.number().int().nonnegative(),
  findings: z.number().int().nonnegative(),
});
export type SecurityResetResponse = z.infer<typeof SecurityResetResponse>;

/**
 * The automation action that fixes open issues (`docs/security-issues.md`): on each run it reads
 * the project's open issues from `sources` at `minSeverity` or above and, when there are any,
 * starts one session to fix a batch of them sized for one pull request: the most severe first,
 * kept together by package or file, at most `maxFindings`. Findings an earlier run handed to a
 * session in the last `SECURITY_CLAIM_DAYS` days are left out, so each run takes the next batch.
 */
export const SecurityFixAction = z.object({
  type: z.literal("fix_security_issues"),
  /** The sources to read; empty: every source the project is linked to. */
  sources: z.array(SecuritySource).default([]),
  minSeverity: SecuritySeverity.default("high"),
  /** The batch size: enough for one reviewable pull request. */
  maxFindings: z.int().min(1).max(SECURITY_FIX_MAX).default(8),
  /** Extra guidance for the agent. */
  instructions: z.string().optional(),
  provider: ProviderId.optional(),
  model: z.string().optional(),
  effort: ReasoningEffort.optional(),
  autonomy: AutonomyLevel.optional(),
});
export type SecurityFixAction = z.infer<typeof SecurityFixAction>;

/** What keeps findings together in one batch: the package, else the file, else nothing. */
function groupOf(f: SecurityFinding): string {
  if (f.package) return `package:${f.package.name.toLowerCase()}`;
  if (f.file) return `file:${f.file}`;
  return `finding:${f.source}:${f.id}`;
}

/**
 * The batch an automation run takes on, sized for one pull request: findings at `min` or above
 * that `skip` (`source:id` keys) doesn't hold, most severe first, in whole groups (every finding
 * of one package, or of one file) while they fit in `max`. The most severe group always goes
 * first, cut to `max` when it alone is bigger.
 */
export function pickFindings(
  findings: readonly SecurityFinding[],
  min: SecuritySeverity,
  max: number,
  skip: ReadonlySet<string> = new Set(),
): SecurityFinding[] {
  const open = findings
    .filter((f) => severityAtLeast(f.severity, min) && !skip.has(findingKey(f)))
    .sort((a, b) => compareSeverity(a.severity, b.severity));
  const groups = new Map<string, SecurityFinding[]>();
  for (const f of open) {
    const key = groupOf(f);
    const group = groups.get(key);
    if (group) group.push(f);
    else groups.set(key, [f]);
  }
  const batch: SecurityFinding[] = [];
  for (const group of groups.values()) {
    if (batch.length === 0) batch.push(...group.slice(0, max));
    else if (batch.length + group.length <= max) batch.push(...group);
    if (batch.length >= max) break;
  }
  return batch;
}

/** A finding's key, `source:id`. */
export function findingKey(f: Pick<SecurityFinding, "source" | "id">): string {
  return `${f.source}:${f.id}`;
}

const location = (f: SecurityFinding) =>
  f.file ? `${f.file}${f.line ? `:${f.line}` : ""}` : f.package ? null : f.where;

/** One finding as a line of text for an agent. */
export function securityFindingLine(f: SecurityFinding): string {
  const pkg = f.package
    ? ` ${f.package.name}${f.package.version ? `@${f.package.version}` : ""}`
    : "";
  const at = location(f);
  const parts = [
    `[${f.severity}] ${SECURITY_SOURCE_NAMES[f.source]} ${f.kind}${pkg}: ${f.title}`,
    at ? `at ${at}` : null,
    f.refs.length ? `(${f.refs.slice(0, 4).join(", ")})` : null,
    f.fix ? `fix: ${f.fix.replace(/\s+/g, " ").slice(0, 300)}` : null,
  ];
  return parts.filter(Boolean).join(" ");
}

/**
 * The brief of a session that fixes `findings`: what each is, where, and how the source suggests
 * fixing it, then how to work. At most `max` characters.
 */
export function securityFixBrief(
  findings: readonly SecurityFinding[],
  opts: { instructions?: string; max?: number; remaining?: number } = {},
): string {
  const max = opts.max ?? 12_000;
  const lines = findings.map((f) => `- ${securityFindingLine(f)}`);
  let list = lines.join("\n");
  if (list.length > max) list = `${list.slice(0, max - 20)}\n- …(cut short)`;
  const names = [...new Set(findings.map((f) => SECURITY_SOURCE_NAMES[f.source]))];
  const by =
    names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");
  const rest = opts.remaining ?? 0;
  return [
    `Fix ${findings.length === 1 ? "this issue" : `these ${findings.length} issues`}, reported by ${by} for this repository:`,
    "",
    list,
    "",
    "- For a vulnerable dependency, upgrade it to a fixed version (the direct dependency that pulls it in, when it is transitive) and update the lock file. Keep upgrades as small as possible and check the changelog for breaking changes.",
    "- For an issue in the code, fix the code and add or update a test that covers it.",
    "- For a hard-coded secret, remove it from the code and read it from configuration instead; say in your summary that the secret must be rotated, since it is in the history.",
    "- Run the project's tests and build. If an issue can't be fixed safely (no fixed version, or a breaking upgrade), leave it and say why in your summary.",
    "- Open a pull request that lists the issues fixed. They are marked resolved after the next scan of the default branch.",
    ...(rest > 0
      ? [
          `- This is one batch: ${rest} more open ${rest === 1 ? "issue is" : "issues are"} left for later runs. Keep this pull request to the issues above.`,
        ]
      : []),
    ...(opts.instructions?.trim() ? ["", opts.instructions.trim()] : []),
  ].join("\n");
}
