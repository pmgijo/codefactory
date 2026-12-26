# Issues to fix from Snyk, Wiz and SonarQube

> Status: **built**, 2026-12-06.

## Why

Companies run Snyk and Wiz across their repositories, and both keep a list of open issues for each repository: vulnerable dependencies, weaknesses in the code, hard-coded secrets, and infrastructure as code. Fixing them means reading each issue in the tool's web console, then making the change by hand. CodeFactory connects to the company's Snyk organization and Wiz tenant, lists a project's open issues next to its work, and lets an agent fix the ones a person picks. An automation can also fix them on a schedule.

## What it does

- **Settings › Snyk & Wiz** (one for the app):
  - **Snyk:** the region (US, US 2, EU, AU) and the organization ID. The API token goes to the OS keychain as `SecretKey` `snyk.token`; a service account token is best.
  - **Wiz:** the tenant's GraphQL endpoint, the token endpoint (`https://auth.app.wiz.io/oauth/token` unless the tenant is a government one), and a service account's client ID. The client secret goes to the keychain as `wiz.clientSecret`. The service account needs `read:vulnerabilities`.
  - A status line for each says whether the credentials work and whose they are.
  - The secrets are never sent to agents, the browser, logs or transcripts. They go only to their own tool's hosts.
- **Project › Settings › Snyk & Wiz** (per project, `Project.security`):
  - The project's **Snyk targets**. **Find in Snyk** lists the organization's targets whose name starts with the repository's `owner/name`.
  - Its **repository in Wiz** (`owner/name`, filled in from GitHub), and optionally the Wiz project that holds it, which makes reads faster.
- **SonarQube** uses the connection in **Settings › SonarQube** and each project's Sonar link (`docs/sonar.md`). Its open issues on the main branch are a third source: bugs, vulnerabilities and code smells, with Sonar's severity mapped as blocker → critical, critical → high, major → medium, minor → low, info → info (newer servers' impact severities map the same way, and the most severe impact wins).
- **Project › Security** (shown once the project is linked to any of the three):
  - The open issues the tools report, most severe first, filtered by source, severity, category and text: title, package and version, file and line, CVE/CWE/rule IDs, and the tool's suggested fix, with a link to the advisory or the tool's page. Source statuses stay visible when filtering. The fix action remains visible while scrolling, explains why it is disabled, and sends only visible ticked issues; selections hidden by filters are retained and counted.
  - **The last report is kept** (`security_reports`): the tab shows the report it last read, also after a restart, with when it was read, and asks the tools again only on **Refresh**, when the project's links change, or once the connections are checked again (new credentials). The fix automations and the factory always read the tools themselves.
  - **Being fixed** (added 2026-12-12): each issue a fix holds is tagged with what holds it and where it stands, linking to its session and pull request: a factory batch, an automation run or a fix session; fixing, PR open, merged (waiting for the tool's next scan), fix failed, or left on purpose (the factory's builder left it: a false positive, or no fixed version yet). Left on purpose never stops you fixing it yourself; the automations leave those issues alone. A rejected factory batch (declined, dismissed or reset) and an automation run whose session ended, stopped or was archived without a pull request hold nothing. **Hide being fixed** leaves them out. An issue whose fix is still going (fixing, or PR open) can't be ticked, and the server refuses it with 409.
  - **Reset** (next to **Refresh**) frees every issue held by a fix with no open pull request and no session at work: factory batches (merged ones included), automation runs and fix sessions let go of their issues, and the factory takes them again. It clears what kept them out of the next batch too: a rejected batch, the 14 days after a merge, and the two tries before an issue is left to you. Unfinished batches (waiting, stuck partway, handed over or failed) are also rejected, like **Dismiss** for all of them at once. Fixes with an open pull request or a session at work keep theirs. A merged fix the tool hasn't scanned yet can be taken again, so scan the main branch before pressing it.
  - The tab's controls: the source counts under the heading with **Reset** and **Refresh** beside them; one filter bar with the search, source, severity, category and **Hide being fixed**; and the selection buttons beside **Fix with a session** in the bar that stays at the bottom.
  - Tick some, or select the first 10 or 20 visible issues (most severe first, skipping those being fixed), and **Fix with a session** starts one agent session with them as its brief (at most 100). The session records them (`startMeta.securityFindings`), so the factory and the automations leave them alone until it's archived, or for 14 days once its pull request merged or it failed. The selection buttons replace the visible selection and keep hidden selections. The brief says how to fix each kind of issue: upgrade the dependency and its lock file, fix the code and add a test, or move a secret out of the code and say it must be rotated. The agent runs the tests and opens one pull request.
- **The fix automations** (an action, `fix_security_issues`, and three built-in templates: **Fix Snyk issues**, **Fix Wiz issues** and **Fix SonarQube issues**, one per source):
  - Each run reads the project's open issues from its source at a severity or above (high by default) and takes **one batch, sized for one pull request** (8 by default, 10 for Sonar, at most 100), never the whole list.
  - A batch is the most severe issues first, kept together: every issue of one package (across sources), or of one file, goes in the same batch while it fits. The most severe group always goes first, cut to the batch size when it alone is bigger.
  - The run records its batch (`AutomationRun.findings`). Later runs in the project leave those issues out while the run's session is at work or its pull request is open, and for 14 days (`SECURITY_CLAIM_DAYS`) once it merged, so each run takes the next batch while the earlier pull request waits to be merged and scanned. A run that failed or was cancelled, or whose session ended, stopped or was archived without a pull request, frees its batch at once. Runs also leave out issues a factory batch or a fix session holds.
- **One list of claims** (`FindingClaims`, `services/security/claims.ts`): the factory's findings intake, the automations, **Fix with a session** and the Security tab's tags all read which issues a fix holds from the same place, so none of them hands an issue to a second fix while the first is on its way to a merge.
  - The brief says how many issues are left for later runs, and to keep the pull request to its batch.
  - With nothing left at that severity, the run ends without starting a session.
  - The templates run each weekday morning, 20 minutes apart, once a day, and are off until switched on, like every automation.
- **Agents** (`list_security_issues`, listed in projects linked to any source): the same report, with each source's status and the findings filtered by `sources`, `minSeverity`, `paths` (repository-relative files or folders, matched against the issue's file or, for a dependency issue, its manifest) and `pr` (only the files that pull request changes, read from GitHub), most severe first, at most 200. These are issues already on the default branch; `pr` narrows them to the code an agent touches, and doesn't show issues the pull request adds. The server reads the sources with its own credentials. For what a pull request adds, agents use `get_sonar_report` (`docs/sonar.md`) and `get_snyk_pr_report`.
- **`get_snyk_pr_report`** (agents and PMs, GitHub projects): Snyk's API lists issues of monitored branches only, so for a pull request this reads what Snyk's PR checks reported to GitHub on its head commit: check runs whose name or app says "snyk" (result, title, summary, and up to 100 file:line annotations each), commit statuses whose context says "snyk", and open code scanning alerts from a Snyk tool on `refs/pull/<n>/merge` (when the repository uploads Snyk's SARIF). It uses CodeFactory's GitHub connection, not the Snyk token. How much file-level detail there is depends on how the repository runs Snyk; when a failing check gives only a summary, the tool says so and gives its link.

The sources report on the default branch. A fixed issue leaves the list after the tool's next scan of the default branch, once the fix is merged.

## How it reads Snyk

Snyk's REST API, version `2024-10-15`, with `Authorization: token <token>`. The host comes from the region: `api.snyk.io`, `api.us.snyk.io`, `api.eu.snyk.io` or `api.au.snyk.io`. Every call is a GET.

| Call | For |
|---|---|
| `GET /rest/self` | The connection status: who the token is. |
| `GET /rest/orgs/{org}/targets?display_name=<owner/repo>` | **Find in Snyk.** |
| `GET /rest/orgs/{org}/projects?target_id=<target>` | The active projects of each linked target (one per manifest or code scan). |
| `GET /rest/orgs/{org}/issues?scan_item.type=project&scan_item.id=<project>&status=open` | Each project's open issues. Ignored ones are left out. |

- Lists page with `links.next`, up to ten pages of 100 per list. A `next` link to another host is refused, so the token never leaves Snyk.
- Severity is the issue's `effective_severity_level`.
- The package comes from `coordinates[].representations[].dependency`, and the file and line from `sourceLocation`.
- The fix is the first remedy's description. The references are `problems[].id` (Snyk IDs and CVEs).

## How it reads Wiz

- **Signing in.** The client ID and secret are exchanged at the token endpoint (`grant_type=client_credentials`, `audience=wiz-api`). The bearer token is kept until a minute before it expires.
- **Queries.** GraphQL POSTs to the tenant endpoint, paged with `pageInfo.endCursor`, at 500 a page and up to ten pages per kind. Two kinds of Wiz Code finding are read, each limited to open findings of medium severity or above on a default branch:
  - `vulnerabilityFindings`, filtered to `codeToCloudPipelineStage: [CODE]`: vulnerable libraries.
  - `sastFindings`: weaknesses in the code.
- **Narrowing.** The Wiz project narrows both queries when it is set. The two filters spell it differently: `projectIdV2: { equals: [...] }` for library findings, and `projectId: [...]` for code findings.
- **Matching the repository.** Wiz has no filter for a single repository that CodeFactory relies on. The repository is matched on CodeFactory's side: `vulnerableAsset.repositoryName`, or the branch asset's name `owner/repo/branch`. In a large tenant, set the Wiz project, or the ten-page cap may stop the read before it reaches this repository's findings (the Security tab says so when it does).
- **The connection check** reads one library finding.

## How it reads SonarQube

`GET /api/issues/search?componentKeys=<key>&resolved=false&ps=500&p=<page>&s=SEVERITY&asc=false` for each Sonar project of the link, page by page up to 6,000 issues (`SONAR_FINDINGS_MAX`), so the next ones to fix are there when the most severe are all being fixed (the Security tab shows the 500 most severe that match its filters at a time), with no branch (Sonar answers for the main branch), plus `organization` on SonarCloud. The token goes as HTTP basic auth, as for pull request reports. The file is the component's path from the repository root, under the link's folder.

## Failure

If a tool can't be read, its part of the Security tab says why and the other tool's issues still show. An automation run fails with the reason only when every source it reads failed.

## Code

- Contracts: `packages/contracts/src/security.ts` (settings, `SecurityLink`, `SecurityFinding`, `SecurityReport`, the `fix_security_issues` action, `pickFindings`, `securityFixBrief`).
- Server: `apps/server/src/services/security/` (`snyk.ts`, `wiz.ts`, `sonar.ts`, `http.ts`, `service.ts`), routes `apps/server/src/routes/security.ts` (`GET /api/security`, `GET /api/projects/:id/security`, `GET /api/projects/:id/security/snyk-targets`, `GET /api/projects/:id/security/claims`, `POST /api/projects/:id/security/fix`, `POST /api/projects/:id/security/reset`: `releaseFindings` in `services/factory/decisions.ts`, then `FindingClaims.release`). The automation run is in `services/automations/executor.ts` (claims: `FindingClaims`), and the templates in `apps/server/templates/automations/fix-{snyk,wiz,sonar}-issues.md`.
- Web: `apps/web/src/components/security/`, `apps/web/src/lib/security.ts`, and the action's fields in `components/automations/action-editor.tsx`.
