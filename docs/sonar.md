# Sonar details for failed checks

> Status: **built**, 2026-12-03.

## Why

Many teams run SonarQube (or SonarCloud) in CI, and its quality gate can block a pull request. On GitHub the check only says it failed; what failed (coverage below the threshold, new issues, hotspots to review) is on the Sonar server, behind its own sign-in. An agent fixing its pull request can't see it, and a person has to open Sonar and copy it across.

## What it does

- **Settings › SonarQube** (one for the app): the server's address (`https://sonar.acme.com`, or `https://sonarcloud.io` with an organization) and a user token. The token goes to the OS keychain (`SecretKey` `sonar.token`), never to agents, the browser, logs or transcripts. The status line says whether the token works, whose it is and the server's version.
- **Project › Settings › SonarQube** (per project): the project's Sonar keys, each with the folder it analyses (empty for the whole repository; a monorepo usually has one per app), the GitHub check that reports Sonar (empty: any check whose name says "sonar"), and whether the CI analyses **pull requests** (the usual) or **branches**. **Find in the repository** proposes the keys from `sonar-project.properties` files (their folder, or `sonar.projectBaseDir`) and from scanner arguments in `.github/workflows` (`-Dsonar.projectKey=…`, paired with `-Dsonar.projectBaseDir=…`); the person checks them and saves.
- **PR panel**: under a failed Sonar check, **What Sonar found**: for each Sonar project with a failing gate or open findings, the failing conditions (`new_coverage is 61.5, needs ≥ 80`), the issues (message, file:line, rule, severity) and the hotspots, with a link to the project's page in Sonar.
- **Agents**: when a pull request's Sonar check fails, the CI failure message to the session that owns it (PR feedback, `DESIGN.md` §8) and the factory builder's revise prompt carry the same details as text, so the agent fixes the issues without opening Sonar. A hotspot that is safe as written needs a person to mark it reviewed in Sonar; the message says so.
- **`get_sonar_report`** (an agent and PM tool, listed in GitHub projects with a Sonar link): the same report for a pull request on demand (`number` defaults to the session's PR; `fresh` reads it again), so an agent can check after a push, or when no failure message came. It says when Sonar has no analysis of the PR yet, and which Sonar projects couldn't be read. The token stays on the server.

## How it reads Sonar

Read-only, from the server, with the token as HTTP basic auth (every SonarQube version and SonarCloud accept it):

| Call | For |
|---|---|
| `GET /api/qualitygates/project_status?projectKey&pullRequest` | The gate and its conditions. A 404 means no analysis of that key for the pull request (it didn't touch that app): the key is left out. |
| `GET /api/issues/search?componentKeys&pullRequest&resolved=false` | Open issues, most severe first, at most 100 per key (the total is kept). |
| `GET /api/hotspots/search?projectKey&pullRequest&status=TO_REVIEW` | Hotspots still to review, at most 100 per key. |
| `GET /api/users/current`, `/api/server/version` | The connection status. |

`branch=<head branch>` replaces `pullRequest=` when the project analyses branches, and SonarCloud adds `organization=`. Up to six keys are read at once, and a report is reused for the same head commit for two minutes (**Read again** in the PR panel reads it now). A file path from Sonar (`<key>:<path>`) is shown from the repository root: under the key's folder when Sonar's paths are relative to it.

If Sonar can't be reached or isn't set up, nothing else changes: the PR panel says why, and agents get the failing check's name and link as before.

Paste the **raw token** from Sonar, not the Base64 value used in a manually constructed Basic
authorization header. CodeFactory reads the token back after saving to verify that the secret
store preserved it, and rechecks the connection when a token is saved or removed. If the OS
keychain module is unavailable, the save notice says the token is kept in memory only and must
be entered again after a restart. A successful save confirms storage, not that Sonar accepted the
token; use the connection status to check authentication.

For development, `pnpm dev` enables Node's environment proxy support, so the server uses
`HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` when they are configured. This applies to the
development launcher, not to the installed CLI.

## Code

- Contracts: `packages/contracts/src/sonar.ts` (`SonarSettings`, `SonarLink`, `SonarReport`, `sonarReportText`).
- Server: `apps/server/src/services/sonar/` (`client.ts` calls and parsing, `detect.ts` key detection, `service.ts`), routes `apps/server/src/routes/sonar.ts` (`GET /api/sonar`, `GET /api/projects/:id/sonar/pr/:number`, `POST /api/projects/:id/sonar/detect`). The messages: `services/sessions/pr-feedback.ts` and `services/factory/failures.ts`.
- Web: `apps/web/src/components/sonar/`, `apps/web/src/lib/sonar.ts`.
