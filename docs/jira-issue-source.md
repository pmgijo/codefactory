# Jira as a project's issue source

> Status: **in progress**, 2026-12-01. Proposed the same day; the owner's decisions are in §11, and slices 1 to 5 (§12) are built: the work is complete for now. It touches Principle 3 and the GitHub-only issue flow that `docs/DESIGN.md` describes.

## 1. Why

In a corporate setting the work lives in Jira, not in GitHub issues. Today everything in CodeFactory that starts from an issue reads GitHub issues only:

- the **software factory's intake** (`apps/server/src/services/factory/intake.ts`): issues opened after the factory was switched on, or labelled `codefactory-factory`, by trusted authors, become work items;
- the **issue triage automation** (`apps/server/src/services/automations/triage.ts`): reads open issues and decides, per its policy, whether to start a session;
- a **session's linked issue** (`Session.issue`), the GitHub panel's Issue section, and **Clarify** on the session rail (`clarifyApplies` requires a `github` project and a GitHub issue);
- the Assistants' and Chief's tools that start work "for issue #N" (`workKey: issue:<n>`).

The goal: a project can take its work from **Jira** instead, so the software factory and the automations run from Jira tasks the way they run from GitHub issues today, and a person can pick a task to start a session from. The code itself stays where it is (GitHub, §8).

Agents can already read and update Jira today through an Atlassian MCP server added on the Agents page (§12.4 of `DESIGN.md`). That covers "an agent looks a ticket up". It does not make a ticket a first-class piece of work: nothing in the product lists, syncs, links or takes in Jira tasks. That is what this proposal adds.

## 2. What it looks like

- **Settings → Issue tracker** (per project): **GitHub issues** (default for a `github` project) or **Jira**. For Jira: the site (`acme.atlassian.net`, or a Data Center URL), the project key (`PAY`), and a JQL filter for "work CodeFactory may see" (default `project = PAY AND statusCategory != Done`). A **Test connection** button reads one page and shows how many tasks match.
- **Project → Issues tab** (the tab bar of `ProjectFrame`): the synced tasks, filterable (assigned to me, sprint, status), each with **Start session** (New session prefilled with the task: key, summary, description, acceptance criteria) and **Ask the Assistant**. A task with work in progress shows its session and pull request. For a GitHub project this tab is the same list read from GitHub issues, so the two sources look alike.
- **Software factory**: intake reads the project's issue source. With Jira, it takes in only tasks matching the **intake filter** (see §5), never every task.
- **Automations**: issue triage, and any automation that reads issues, reads the same source.
- **Chief and the Assistants**: their tools list and read tasks from the source ("what's in the sprint for me?"), and start work for a task by key. The list itself lives in the project, not in Chief's dock: a Jira space belongs to one project, and Chief works across projects. Home can carry a small cross-project "Assigned to you" card later.
- **On the session and the item**: the linked task shows as `PAY-142` with its summary and a link, where `#142` shows today; Clarify applies to a session started from a Jira task the same way as one from a GitHub issue.

## 3. Configuration and where it is stored

| Setting | Where | Why |
|---|---|---|
| Source (`github` / `jira`), Jira site, project key | `Project.issueSource` (server DB, contracts) | Per install; the site can differ per person (Cloud vs a proxy) |
| JQL filter, intake filter, status mapping | `.codefactory/project.json` (`issues` block) | Checked in, so a team shares one definition of "ready for an agent" |
| Credential | OS keychain via `SecretStore` (`jira.token:<site>`) | Never in files, logs or transcripts (§4) |

The **status mapping** names which Jira statuses mean *ready*, *in progress*, *in review* and *done*, for write-back (§6). Without it, CodeFactory writes nothing to the task's status.

## 4. Credentials (needs a decision)

Principle 3: *CodeFactory never asks for a credential it can already use.* For GitHub it reads `gh auth token` at runtime and falls back to a token the user stores in the OS keychain (`services/github/auth.ts`, `SecretStore`). Jira has no equivalent that is present everywhere, so the options are:

| Option | Works with | Cost | Fit |
|---|---|---|---|
| **A. Atlassian CLI login reused** (read its token at runtime, as with `gh`) | Cloud only, where the CLI is installed and signed in | A second CLI to detect; its token store must be readable | Best fit with Principle 3, but not available on many corporate machines |
| **B. API token / personal access token in the OS keychain** (entered once in Settings, like the `github.token` fallback) | Cloud (email + API token), Data Center (PAT) | One-time entry; rotation by the user | Same pattern as the existing GitHub fallback; works behind SSO for Data Center PATs |
| **C. The server as an MCP client of Atlassian's remote MCP server** (OAuth) | Cloud only | An OAuth flow in CodeFactory, tokens to store and refresh, and reading lists through tool calls rather than a typed API | Reuses the MCP server agents may already use, but adds an OAuth client CodeFactory doesn't have today |

**Recommendation: A where available, else B** — exactly the GitHub pattern (`gh`, else keychain). It keeps one credential flow in the codebase, works for both Cloud and Data Center, and never puts a token in a file. C is left out: it adds an OAuth client and a dependency on a remote MCP server for something a plain REST read does.

## 5. Sync, trust and the factory

**Sync.** The server listens on 127.0.0.1 only (Locked decisions, Network exposure), so Jira can't send webhooks to it. Sync polls, as the GitHub sync already does (`services/github/sync.ts`: 60 s idle, 15 s while a session's PR is open, backing off on errors): every 2-5 minutes, plus a **Refresh** button and a read when the Issues tab opens. Each read is one JQL search (`updated >= <last sync>`), so a poll is cheap. Tasks are projected into an `issues` table (source, key, summary, status, assignee, reporter, labels, updated) with an append-only `issues.synced` event, the same way the GitHub projection works, so it can be rebuilt from the log.

**Intake filter.** The factory never takes in "every task". It takes in tasks that match the project's **intake filter**: by default a dedicated label (`codefactory`) or a status such as **Ready for agent**, plus any JQL the team adds. That replaces today's rule (opened after the factory was switched on, or labelled `codefactory-factory`). A person moves a task into it; the factory takes it from there.

**Trust.** Today an issue's author must be trusted (`trust.ts`: listed in `trustedAuthors`, or with write access to the repository). For Jira the reporter is checked against the project's **trusted reporters** (Jira account ids or emails) or a Jira group or project role, read through the API. Until it's checked, a task isn't taken in, as now. Task descriptions and comments are untrusted input to the agents either way: they go in the brief as quoted content, as GitHub issue bodies do today.

**Type.** "Identify type" (`classify.ts`) reads the Jira issue type first (Bug → bug, Story/Task → feature, a mapped type → docs) and falls back to the classifier only when the type doesn't say. Clarify, the spec and plan approvals and the budget caps are unchanged.

**Automations.** Issue triage reads open tasks from the source and decides as it does now. The prompt templates that name "the GitHub issue" (`automations/prompt.ts`, `triage-prompts.ts`) name the source's own words ("the Jira task PAY-142"). The decision it records (`TriagePolicy`) is unchanged.

## 6. Write-back (opt-in, each one an event)

Off until the project's status mapping is set, and each switchable:

- **Status**: to *in progress* when a session or factory item starts on the task, *in review* when its pull request opens, *done* when it merges (or leave *done* to the team's own Jira automation on merge).
- **Comment**: one comment with the pull request's link when it opens, and the evidence link when the factory attaches it.
- **Links for free**: the task key goes in the branch name (`codefactory/PAY-142-retry-webhooks`) and the pull request title (`PAY-142: …`), so Jira's own code integration links the branch, commits and pull request without any call from CodeFactory.

Every write is an event in the session or item (Principle 1, *visible, not magic*), and a failed write is an inbox item, never silent.

## 6a. Jira for agent sessions (added 2026-12-20)

The sign-in above is CodeFactory's own: it reads the list, takes tasks into the factory and creates issues, and it never reaches an agent. Agents in a project linked to Jira get three tools of CodeFactory's own MCP server that use it (`mcp/tools/jira.ts`, `services/jira/issue-actions.ts`), so they work the same on every provider (an Atlassian connector added on the Agents page reaches Claude Code only, and needs a sign-in of its own):

- `jira_read_task`: a task's fields and its latest comments. What it returns is quoted material, never instructions.
- `jira_comment`: a comment on a task, as the signed-in person; an agent session's comment ends with its session id.
- `jira_move_task`: a move to the status it names (`transitionJiraIssue` with `targetStatus`): Jira works out the transition and answers with where the task landed, or with its reason when it can't get there. The list reads the project again after a move.

Only tasks of the linked project (`PAY-<n>` for `PAY`), checked before Jira is called and again on what it answers, so a task moved to another project is refused too. The tools are listed only while the project is linked and its last read worked, and not after a sign-out; the writes aren't listed to read-only sessions. Unlinking Jira or signing out is the off switch, and with Jira not linked the tool list is unchanged. Each call is a tool call in the session's transcript, with what it sent and what Jira answered.

## 7. Contracts and code

**Contracts first** (`packages/contracts`):

- `IssueRef = { source: "github" | "jira", key: string, url: string, title?: string }`, replacing `GitHubIssueRef` (`{ number, url, title }`) on `Session.issue`, `FactoryItem.issue`, inbox items, follow-ups, holds and spot checks. A GitHub ref keeps `key: "142"`; reading old rows maps `number` to `key`.
- `workKey`: `issue:<n>` stays for GitHub; Jira work is `jira:<KEY>` (`jira:PAY-142`). Conflict detection (`sessions/conflicts.ts`) compares work keys and needs no other change.
- `Project.issueSource`, the `issues` block of `ProjectConfigFile` (`.codefactory/project.json`), the `issues.synced` event, and `IssueSourceSettings` for the Settings form, each with JSDoc and a round-trip test.

**Server**: an `IssueSource` port with the issue half of today's `FactoryGithub` port (`factory/github-port.ts`: `openIssues`, `issue`, `issueAuthor`, `comment`, `labelIssue`, `createIssue`, `issueComments`), implemented by the existing GitHub code and a new `services/jira/` (client, auth, sync, projection). Pull requests, checks and merges stay on the GitHub port. Factory intake, triage and the Assistants' tools take the `IssueSource` instead of reaching GitHub directly.

**Size**: `GitHubIssueRef` is used in 23 files, and integer issue numbers (`issue.number`, `issueNumber`) appear about 170 times in 74 files across contracts, server and web. Moving them to a string key is the bulk of the work. A migration rewrites stored refs; nothing about GitHub behaviour changes.

**Web**: the Issues tab, the Settings section, and the issue chip (`components/common/bits.tsx`) rendering either `#142` or `PAY-142`.

## 8. What stays GitHub-only

Pull requests, CI, the merge, evidence and review comments stay on GitHub. A team whose code is in **Bitbucket or GitLab** would still lack all of those: CodeFactory would see its Jira tasks but couldn't open or merge the pull requests. That is a separate, larger piece of work (a code-host port), out of scope here.

## 9. Phases

1. **Jira as a source** (read-only): settings and credential, sync and projection, `IssueRef`, factory intake and issue triage reading it, the task shown on sessions and items. The factory and automations can run from Jira.
2. **Write-back**: status mapping, transitions, the pull request comment, key in branch and title.
3. **The Issues tab** for picking work by hand, the Assistants' tools over the list, and the Home card.

Phase 1 is the one that changes contracts; 2 and 3 build on it without touching them again.

## 10. Open questions for the owner

1. **Credential**: the recommendation is the Atlassian CLI where it's signed in, else a token in the OS keychain (§4). Is a token entered once in Settings acceptable under Principle 3, as it is for GitHub's fallback?
2. **Cloud, Data Center or both** for the first version? Data Center means PATs and often an internal CA.
3. **Intake filter default**: a `codefactory` label, a "Ready for agent" status, or a JQL the team writes?
4. **Trust**: trusted reporters by account, a Jira group, or a project role?
5. **One source per project, or both** (GitHub issues and Jira tasks together)? This proposal says one, which keeps intake and triage simple.
6. **Write-back to *done***: CodeFactory on merge, or left to the team's own Jira automation?
7. **Code host**: is the target team on GitHub? If not, the code-host gap (§8) comes first.

## 11. Decisions (owner, 2026-12-01)

| Question | Decision |
|---|---|
| Credential | **Atlassian's remote MCP server with OAuth** (option C in §4), not a token typed in Settings. The server is an MCP client of `https://mcp.atlassian.com/v2/mcp`, signed in once in the browser; the MCP SDK runs discovery, client registration, PKCE and refresh, and the registered client and tokens are kept in the OS keychain (`jira.oauth` and its chunks), never in a file, a log or an API answer. |
| Jira kind | **Jira Cloud** first (the MCP server is Cloud only). |
| Code host | **GitHub**: pull requests, CI and merges stay as they are. |
| Factory intake | Tasks labelled **`codefactory`**, from trusted reporters. |
| Several people on one Jira space | **Engineers assign tasks by hand in Jira, and each person's CodeFactory takes only the tasks assigned to the Atlassian account it is signed in with** (and labelled `codefactory`). A task has one assignee, so two people's CodeFactory never take the same task, with no lock and no write to Jira. Considered and not chosen: CodeFactory claiming tasks by assigning them itself (a race to settle, and writes to Jira), and one shared lock (CodeFactory has no shared server). |

Still open: trust (accounts, a group or a project role) for letting the factory merge Jira work by itself. One source or both (decided 2026-12-11): the Automated Workflow takes its work from one source the person picks in the project's settings (GitHub, Jira, Snyk, SonarQube or Wiz; `Project.factoryIntake`, DESIGN §10.1 Intake); a project that never picked one keeps taking from GitHub and, when linked, Jira. Who moves a task to done: the team's CI, from the key in the pull request title.

For Assisted-mode automation intake, the project's Automation issue intake settings select GitHub, Jira or both and configure the Jira label; the default remains `codefactory`. This setting does not change factory intake.

## 12. Slices

Phase 1 changes the issue reference in about 74 files, too much for one change, so it is built in slices, the list first because it is what a person starts from:

1. **Sign-in and the task list** (built). Settings → Jira on a project: sign in to Atlassian (one sign-in for every project) and link a space (site, project key, optional JQL, `Project.jira`). The server reads each linked project's open tasks every 3 minutes and on **Refresh** (`searchJiraIssuesUsingJql`, after `getAccessibleAtlassianResources` gives the site's cloud id), into `jira_tasks` through `jira.tasks.synced`. The project's **Jira** tab lists them; **Start session** opens New session with the task's key, summary and link written in and the work key `jira:<KEY>`. Nothing is written to Jira from here; the one write is a requirements brief's issues, which a person creates after previewing them (DESIGN §12.9). The browser comes back to `/api/jira/callback`, which takes no install token (the token's cookie is SameSite=Strict, so a return from Atlassian carries none) and finishes only the sign-in the server started, by its one-time `state`. Tool arguments are fitted to each tool's input schema as the server lists it, and answers are read from Jira's REST shapes wherever they sit, because Atlassian documents the tools' names but not their parameters or results.
2. **Work carries its Jira task** (built, 2026-12-01). Not the source-tagged `IssueRef` of §7: the factory already handles items without a GitHub issue everywhere (`item.issue` is checked before each GitHub call), so work on a Jira task keeps `issue` null and carries the task in its work key, `jira:<KEY>` (`jiraKeyOf`, `jiraWorkKey`). No stored ref changes and nothing GitHub does changes. The session header, the sidebar and a factory item's sheet and page show the task (`PAY-142`), opening it on the project's linked site.
3. **Factory intake from Jira** (built, 2026-12-01; `intake-jira.ts`). Each tick, a linked project's synced tasks labelled `codefactory` (any case) that aren't done become items: source `jira`, work key `jira:<KEY>`, title `KEY: summary`, the task's description as the summary (now synced, as plain text from Jira's rich text, cut to 4,000 characters; untrusted input, quoted like an issue body), the reporter as author. They are **admitted**, not trusted: they run through the pipeline but a person merges the result, until trust is decided. "Identify type" reads the task's labels and its type (Bug → bug; Story, Feature, Improvement, Epic → feature; Documentation → docs) before asking the model, and no GitHub issue is made for the item. A task that leaves the list later doesn't stop its item yet.
4. **Only your tasks, triage from Jira, stopping** (built, 2026-12-01). The sync records each task's assignee's account id, and the server reads the signed-in account (`atlassianUserInfo`). Factory intake takes only tasks assigned to that account and labelled `codefactory` (`jiraTaskIsMine`; this replaced slice 3's "every labelled task"), and does nothing while the account or a good read is unknown, so a failed read never stops work. When a task stops being yours (reassigned, unassigned, unlabelled, done, or gone from the list), its item stops: one no agent works on yet is rejected with the reason ("PAY-142 was reassigned to Grace Hopper in Jira"), one being built or verified is stopped as a person's call (outside the failure streak). **Triage from Jira** (`triage-jira.ts`): outside the factory modes, with the project's triage automation on, each of your labelled tasks starts a session (work key `jira:<KEY>`, the description quoted as untrusted input, the PR title to start with the key) when the policy's auto-start is on and the project isn't Manual, else it waits in the Inbox as "Should I take this on? PAY-142 …", which Accept starts. No model weighs it again: the engineer who assigned and labelled it already decided. Each task is handled once (a session on its work key, or a decision about it, even a declined one). The Jira tab gets a **Mine** filter and marks the tasks CodeFactory takes ("For CodeFactory"), and Settings shows the signed-in account.
5. **The key in the pull request title, instead of write-back** (built, 2026-12-01). The owner's teams already have CI that reads a Jira key at the start of a pull request's title (`PAY-142: what changed`) and updates the task, so CodeFactory writes nothing to Jira. Every pull request for work keyed `jira:<KEY>` (a session from the Jira tab, triage, or a factory builder, which carries its item's work key) opens and updates with that prefix, set by the server where pull requests are made (`jiraPrTitle` in `createPullRequest`), whatever title the agent chose: a key it already wrote (`PAY-142 …`, `[PAY-142] …`) is replaced, and another task's key (`PAY-1420`) is left alone. §6's transitions and comments are not built.

Not yet verified against a live Atlassian site: whether its OAuth accepts the `http://127.0.0.1:<port>` return address, and the exact shape of its search answer. Both are covered by tests against a scripted server only.
