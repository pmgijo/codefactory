# Security issues from Snyk and Wiz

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
- **Project › Security** (shown once the project is linked):
  - The open issues both tools report, most severe first, filtered by severity: title, package and version, file and line, CVE/CWE/rule IDs, and the tool's suggested fix, with a link to the advisory or the tool's page.
  - Tick some and **Fix with a session** starts one agent session with them as its brief (at most 25). The brief says how to fix each kind of issue: upgrade the dependency and its lock file, fix the code and add a test, or move a secret out of the code and say it must be rotated. The agent runs the tests and opens one pull request.
- **The "Fix security issues" automation** (an action, `fix_security_issues`, plus a built-in template):
  - Each run reads the project's open issues at a severity or above (high by default), takes the most severe ones (10 by default, at most 25) and starts one session to fix them.
  - With nothing at that severity, the run ends without starting a session.
  - The run's work key is made from the issues it took. A later run that picks the same issues while their session is still going skips them, as overlapping work does.
  - The template runs each weekday morning and is off until switched on, like every automation.

Snyk and Wiz report on the default branch. A fixed issue leaves the list after the tool's next scan of the default branch, once the fix is merged.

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

## Failure

If a tool can't be read, its part of the Security tab says why and the other tool's issues still show. An automation run fails with the reason only when every source it reads failed.

## Code

- Contracts: `packages/contracts/src/security.ts` (settings, `SecurityLink`, `SecurityFinding`, `SecurityReport`, the `fix_security_issues` action, `pickFindings`, `securityFixBrief`).
- Server: `apps/server/src/services/security/` (`snyk.ts`, `wiz.ts`, `http.ts`, `service.ts`), routes `apps/server/src/routes/security.ts` (`GET /api/security`, `GET /api/projects/:id/security`, `GET /api/projects/:id/security/snyk-targets`, `POST /api/projects/:id/security/fix`). The automation run is in `services/automations/executor.ts`, and the template in `apps/server/templates/automations/fix-security-issues.md`.
- Web: `apps/web/src/components/security/`, `apps/web/src/lib/security.ts`, and the action's fields in `components/automations/action-editor.tsx`.
