# Gated flows for agent work: design proposal

Status: **proposal**, written 2026-11-29 and revised the same day: a planned feature is now one pull request (§8), a review for stalls and token use changed several rules (§15) and proposed a model per step (§15.4), and the gates and flows now cover Assisted projects as well as the factory modes (§16). Nothing here is built. `docs/DESIGN.md` stays the source of truth: when a phase below is agreed, its part is written into §9 and §10.1 there before any code.

Scope: the projects CodeFactory builds, in every autonomy mode that lets an agent change code. In Automated Workflow and dark factory mode the factory loop runs the flows (§3 to §10). In Assisted mode, and in Manual mode where a project opts in, the same gates hold every agent session, and a session that carries a piece of work follows a session flow (§16). A person still merges in Assisted and Manual: the gates are what make what they merge trustworthy. CodeFactory's own repository keeps its current tooling.

## 1. What this adds

Today a factory item is one issue, one agent session and one pull request. Almost every check happens after the pull request opens, and several confirm that evidence exists, not that it is true. This proposal adds six things:

1. **Flows as data.** Each kind of work is a list of steps defined once. Every step names its worker and the gate that must clear before the item leaves it. The server and every view read the same definition.
2. **Gates.** Lint, type, test, security and quality commands that CodeFactory runs itself, plus rules on the diff that catch shortcuts.
3. **Ground truth.** The first time a project sets up gates, in any mode, CodeFactory records what the codebase is and proposes its gates.
4. **Clarify.** A structured interview before a feature is built. A person or the project's context can answer it.
5. **Plan and parts.** A feature too large to build in one go is split into ordered parts. They are built one after another on one branch, each checked before the next starts, and merged as **one pull request**.
6. **Accept.** Before that pull request merges, the feature's original criteria are checked against the whole change.

The rule for all six: agents do the judgement, code enforces everything that can be checked.

| Step | An agent | Code |
|---|---|---|
| Ground truth | Writes architecture and convention notes | Reads the stack, scripts and CI from files; drafts wait for a person |
| Clarify | Writes the questions and a suggested answer with its source | Requires every checklist topic to be addressed; checks each cited source exists; holds the step or lets the wait run out |
| Plan | Proposes the parts | Refuses a plan with a criterion no part owns, a part without a criterion, or too many parts |
| Build | Writes the code | Runs gates after each turn; stops the item when they still fail at the round cap |
| Review | Judges the change | Runs gates and diff rules on the pull request's head |
| Accept | Judges each original criterion, with evidence | Requires a verdict for every criterion |

## 2. Decisions

Confirmed in discussion:

| Topic | Decision |
|---|---|
| Target | Projects CodeFactory builds, not this repository |
| Decomposition | Our own model (a plan with ordered parts), no milestones or phases |
| Planned features | One branch and one pull request, merged once. Parts never merge separately |
| Review findings | Go back to the builder as a revise round, 2 rounds per part |
| Gates still failing after the fix rounds | The item stops for Retry and counts as a failure, so three in a row pause the loop |
| A shortcut found by the diff rules | Goes back to the builder as a revise round; only a person can allow a finding |
| Dark factory interview | Runs, and is answered at once from the project's context |
| Dark factory, no source for a blocking question | Proceed on an assumption that is flagged |
| Automated Workflow interview | Questions are posted on the issue and the item waits |
| Automated Workflow, no answer | After a set time the open questions become flagged assumptions |
| Assumptions | Listed in the pull request |
| Quality rules | Open-source tools run as gates, with no Sonar server |
| Wait before assuming | 24 hours, adjustable per project (`interviewWaitHours`) |
| Pull request built on an assumption, auto-merge on | Merges, and is always put on the spot-check list |
| Planned features in flight | One per project at a time; a second waits in the queue while other work carries on |
| Builder of a planned feature | One session for every part, compacted between parts |
| An unverifiable criterion at Accept | Automated Workflow: waits for a person. Dark factory: flagged at high priority, merged and spot-checked |
| Build order | Flows, gates, ground truth, clarify, planned features (§12). The Floor, once the last step, was dropped and removed (§4.7) |
| Modes | Gates and flows hold in Assisted as well as the factory modes, so a person merges work that was held to the same checks (§16) |
| Models | A model tier per step (strong, mid, small), one escalation before stopping, the user's model kept in Assisted and Manual, and no tier on by default until measured (§15.4) |
| Worktrees | One worktree per piece of work, shared by every agent on it (analyst, builder, gate-fix rounds, reviewer, integrator, parts). Separate pieces of work run in parallel, each in its own. The one exception is the default-branch guard's worktree: one per project, holding no work (§16.7) |
| Mechanical work | A feature marked mechanical skips Clarify and Plan, which show as Skipped on its rail. Gates, review and the merge checks still run in full (§7.7) |

Every decision in this table was confirmed by the project's owner on 2026-11-29. The worktrees row was added the same day, before phase 2: the target repositories are multi-gigabyte monorepos, so a worktree per agent fills the disk. The mechanical-work row was added the same day, after phase 1; it narrows the two interview rows above, which otherwise stand. What is still open is listed in §14: points not yet verified in the code, not choices. The choices for Assisted and Manual mode are in §16.6, confirmed the same day.

## 3. The flows

```
Once per project:   Ground truth ─► drafts and proposed gates wait for a person

Bug:       Reproduce ─► Fix ─► Gates ─► Review ─► Merge
Docs:      Change ─► Gates ─► Review ─► Merge
Feature:   Analyze ─► Clarify ─┬─ one go:  Implement ─► Gates ─► Review ─► Merge
                               └─ planned: Plan ─► Part 1 ─► Part 2 ─► ... ─► Accept ─► Merge

           each part: Implement ─► Gates ─► Review        (one branch, one pull request)
```

| Step | Worker | Gate to leave the step | Cleared by |
|---|---|---|---|
| Ground truth | Surveyor (an agent session, once per project) | Drafts approved or rejected; gates applied or declined | A person |
| Reproduce | Builder | A reproduction is reported; with a verify command, it fails before the fix | Code |
| Analyze | Analyst | Analysis submitted; every checklist topic addressed | Code |
| Clarify | Nobody: the item waits | No blocking question is open | A person, the Assistant, context, or the wait running out |
| Plan | Analyst | The plan passes validation; with spec approval on, a person approved it | Code, then a person |
| Implement, Fix, Change, each part | Builder | Turn gates pass and the work is pushed | Code |
| Gates | Nobody | `pr` gates and diff rules pass on the head | Code |
| Review | Reviewer, on another provider when one is available | An approval that covers the head (for a part: that part's head) | An agent |
| Accept | Reviewer, as its last verdict | Every original criterion met, with evidence | An agent; code checks none is missing |
| Merge | Nobody | Every merge check passes | Code, or a person when auto-merge is off |

- **One session carries an item, as today.** The analyst is that session while it analyzes and plans; the same session then builds. For a planned feature its conversation is compacted between parts (§8.4).
- **A planned feature differs in one way.** Its build is cut into parts, and each part must pass its gates and its review before the next starts. It is still one item and one pull request.
- **Bugs and docs changes have no Clarify step.** A bug's reproduction settles what is wrong, and a docs change is small enough to correct in review.
- **A mechanical feature skips Clarify and Plan** (§7.7): Analyze, then Implement, Gates, Review and Merge.

## 4. How progress is shown

### 4.1 What exists today

Read in the code on 2026-11-29:

- **The factory panel's diagram** (`apps/web/src/components/factory/pipeline-diagram.tsx`): Issue, Identify type, the Bug, Feature and Docs lanes, Merge. Each item is a chip on the node of its step.
- **The Factory view's Board** (`factory-view/stages.ts`): six stages (Intake, Identify type, Building, Reviewing, Merge queue, Merged) and a **Needs you** lane. Every card has one of four markers: running, waiting, needs a person, failed.
- **The Factory view's Floor** (`factory-view/floor/`): the 3D workshop, with a figure per agent at the station for its step. *(Removed from the product on 2026-12-01 (#23); §4.7.)*
- **The item's step trail** (`factory-view/step-trail.ts`), in the side sheet.

The steps are written out in three places: `pipelineStep` in the contracts, `PIPELINE_STEPS` in `step-trail.ts` and `place()` in `pipeline-diagram.tsx`. A new step today means three edits that must agree.

### 4.2 One definition for every view

A new contracts module, `factory-flows.ts`, holds the flows of §3 as data: each step with its id, label, worker role and gate. One pure function, `gateTrail(input)`, returns for each step of the work's flow its gate state, the session working on it and a line of detail. Its input is a small interface that a factory item and a session's work (§16.5) both supply, so the same function and the same rail serve every mode. It is shared by the server and the UI and unit-tested, the way `factoryNeed` already gives the Board, the header and the digest one definition of "needs you".

`pipelineStep`, the step trail and the diagram are then derived from it. This first change alters no behaviour.

### 4.3 Gate states

| State | Mark | Means |
|---|---|---|
| Locked | ○ | An earlier step hasn't cleared |
| Working | ● | The step's worker is in a turn |
| Checking | ◔ | CodeFactory is running the gate's commands |
| Waiting on a person | ◇ | An interview or a plan waits for you |
| Passed | ✓ | The gate cleared |
| Passed on an assumption | ◐ | It cleared with at least one flagged assumption |
| Failed | ✗ | It went back to its worker, or the item stopped |
| Skipped | – | The flow has the step but this item doesn't need it |
| Off | ⊘ | The gate exists but is turned off for this work (a Manual project without gates, or a session whose checks loop was turned off), so nothing checked it |

### 4.4 The gate rail

Every piece of agent work gets a gate rail, in every mode: its flow left to right, the worker under each step and the gate between steps. For a factory item it replaces the step trail in the side sheet and heads the item page; for a session's work in Assisted or Manual mode it heads the session view (§16.5).

```
#153  Rate-limit the export endpoint                     feature · ≈ $1.84

 Analyze ─✓─ Clarify ─◐─ Implement ─●─ Gates ─○─ Review ─○─ Merge
 analyst     2 answered   builder        lint  ✓    reviewer    queue
 Claude      1 assumed    Claude · 6 min types ✓    (not started)
                                         tests ◔
```

- **Workers.** Each step shows who did or does it: the role, the provider's mark, the model on hover, and how long the current turn has run. Clicking a worker opens its session, as clicking a chip does today.
- **Gates.** Clicking a gate opens what it checked: each command with its exit code, duration and the end of its output (the `CheckResult` the checks card already shows), each diff rule's findings, or the interview's answers.
- **Assumptions.** A gate passed on an assumption lists the assumptions, with **Answer now** beside each.
- **As drawn** (2026-12-01). The rail is a stepper: a gate's state is drawn on the node of the step it lets work leave, one round icon per step, and the line between nodes is solid up to the step the work has reached and dashed after. In a row the steps share one width and the note under a step is clamped to two lines; in a column (the GitHub panel, the item's side sheet) the nodes run down a vertical line with the text beside them. Clicking a node opens what its gate checked.

### 4.5 The Board

- **Stages.** A **Preparing** stage is added between Identify type and Building. It holds items at Reproduce, Analyze, Clarify and Plan, which today sit in Building. Reviewing becomes **Gates and review**.
- **Cards.** Each card shows its gates as a row of marks (`✓ ✓ ◔ ○ ○`) in place of today's "5/8 checks", with the current worker's provider mark.
- **Planned features.** One card, like any item. It says where the build is ("Part 3 of 5 · review") and carries one mark per part.
- **Needs you.** The lane gains the new needs of §4.8.

### 4.6 The part strip

A planned feature's item page and side sheet show its parts under the rail, in build order, with the same marks:

```
#140  Export invoices as CSV            planned · PR #151 (draft) · ≈ $6.20

 Analyze ─✓─ Clarify ─◐─ Plan ─✓─ Parts ─●─ Accept ─○─ Merge

 P1  CSV writer         ✓ built    gates ✓✓✓   review ✓
 P2  Export endpoint    ✓ built    gates ✓✓✓   review ✓   1 revise round
 P3  Permissions        ● review   gates ✓✓✓   reviewer · Codex · 4 min
 P4  Download button    ○ next

 Criteria                                   Part   State
 C1 A CSV file downloads from the list      P4     ○ not built
 C2 Columns match the invoice table         P1     ✓ reviewed
 C3 Only users with export rights get it    P3     ● in review
 C4 An empty list exports a header row      P1     ✓ reviewed
```

- **A part's row** opens what its gates checked and what its review said.
- **The criteria table** shows which part owns each of the feature's criteria. After Accept it shows each criterion's verdict and evidence.
- **A stopped feature says where**, at the top: "Stopped at P3: tests still fail after 3 rounds. Retry resumes at P3."

### 4.7 The Floor

**Dropped (the owner, 2026-12-01).** The additions below, which were phase 6, are dropped, and the Floor mode itself was removed from the Factory view on 2026-12-01 (#23). Nothing in this design builds on the Floor any more: the gate rail (§4.2), the step trail and the Factory view's other modes carry what the Floor was to show. The text is kept for the record and is not to be built.

~~The Floor already places a figure at the station for its step and shows what it waits on. The additions are small and come last (phase 6):~~

- ~~**PREP** gains an interview desk. An analyst whose questions wait on a person stands beside it in the existing "waiting for approval" pose.~~
- ~~**A gate arch** stands between zones. It lights green, amber or red for the items passing through it, from the same gate states.~~
- ~~**A planned feature's crate** shows its part count ("3/5").~~

~~I read the Floor's entry files only, so this part is sized roughly.~~

### 4.8 Needs you

`FactoryNeedKind` (the one definition of work that waits on a person) gains:

| Need | Label | Raised when |
|---|---|---|
| `answer_interview` | Answer 3 questions | An Automated Workflow item waits at Clarify |
| `approve_plan` | Approve the plan (4 parts) | Spec approval is on and a plan waits |
| `review_ground_truth` | Review the project's ground truth | The first survey finished |

Each also raises one inbox item, following the spec-approval item's pattern (`inbox:factory-spec:<item>`): one per item, resolved by the loop once nothing waits. A planned feature stopped at a part uses the existing `retry` need.

### 4.9 Where the views get it

`FactoryStatus` already reaches the UI live over the WebSocket. `FactoryWorkItem` gains the item's gate trail and, for a planned feature, its parts with their states. The mock client's factory fixtures (`apps/web/src/lib/api/mock/fixtures/`) get the same fields, so the UI can be developed without a server.

## 5. Gates

### 5.1 What exists today

Read in the code:

- **Project checks.** `.codefactory/project.json` lists `checks`: commands that pass when they exit 0, each a string or `{ command, timeoutSec }`, at most 20. The server reads them from the project's own folder when a session is created and freezes them on the session (`freezeChecks`), so an agent that edits the file in its worktree can't change what runs.
- **The checks loop.** `ChecksLoop` runs a session's frozen checks after each root turn through the runner's `check.run` command, shows them as a card, and sends failures back to the agent, at most `maxRounds` times (3 by default, 10 at most). A message from anyone but CodeFactory starts the count again.
- **Factory builders don't use it.** `FactorySessions.start` passes no `untilChecksPass`, so the loop is off for every factory session.
- **The audit.** `FactoryTuning.auditCommand` runs once in the builder's worktree during verification, and fails the `security` merge check.
- **Test results.** The `test_results` merge check passes on a `## Test results` heading in the pull request's description, or on attached output. The content isn't read.

### 5.2 A check becomes a gate

`ProjectCheck` gains three optional fields. A project that sets none behaves as today.

```json
{
  "checks": [
    { "name": "Lint", "kind": "lint", "stage": "turn", "command": "pnpm exec oxlint --deny-warnings" },
    { "name": "Types", "kind": "types", "stage": "turn", "command": "pnpm exec tsc --noEmit" },
    { "name": "Tests", "kind": "tests", "stage": "pr", "command": "pnpm test", "timeoutSec": 1800 },
    { "name": "Dependencies", "kind": "security", "stage": "pr", "command": "pnpm audit --prod" }
  ]
}
```

- **`kind`**: `lint`, `types`, `tests`, `security`, `quality` or `other`. It decides which merge check a result feeds and how the gate is labelled.
- **`stage`**: `turn` (after a builder's turn that changed code; the default) or `pr` (once per head the builder pushed, before review).
- **`name`**: what the rail shows; the command when absent.
- **`ciCheck`** (optional): the name of the CI check on GitHub that runs the same thing. The default-branch guard (§5.3) reads that check's result on the default branch's head and runs nothing locally when it has one.

A gate that should look at changed files only reads the base commit from an environment variable CodeFactory sets (`CODEFACTORY_BASE`), so the command decides how to use it. CodeFactory doesn't rewrite commands.

### 5.3 Three points where gates run

| Point | What runs | On failure |
|---|---|---|
| After a builder's turn | `turn` gates, through the existing checks loop | The failures go back to the builder; at the round cap the item stops for Retry with the gate's output as its reason, and counts as a failure toward the loop's pause |
| Before review, per head the builder pushed | `pr` gates and the diff rules, in the builder's worktree | The `gates` or `diff_rules` merge check fails: a revise round |
| At merge | Nothing new runs: the merge needs passed results recorded for the head it merges | The pull request waits, as it does today for an approval that covers another head |

Results are recorded on the item per head commit (`FactoryItem.gates`), the way an approval covers one head today. A commit that skipped the gates has no results, so it can't merge. A head GitHub made by merging the default branch in keeps the results of the head before it, as the audit's result is carried over today (`carryAuditOver`); CI covers that head.

**Two loops, one builder.** Today the building step and the checks loop would work against each other:

- Checks run while the session is idle. The building step sends an idle builder without a pull request its reminder at once, and a waiting message ends a check run.
- That reminder comes from the factory, and a message from anyone but CodeFactory starts the round count again, so the cap would not hold.
- After the reminder, an idle builder fails its item once the grace period is over (`idleGraceMin`, 10 minutes).

So the building step must wait while a check run is in progress or its failures are on their way to the builder, must send no reminder while gates are failing, and must treat the round cap as the gates' own failure. This is the main design work of phase 2.

**Gates run only when there is something to check.**

- Only in the steps that change code (Implement, Fix, Change, a revise round), never after an Analyze or Plan turn.
- Not when the worktree is unchanged since the last run that passed.

**A gate that is already red isn't the builder's to fix.** Each gate also runs once on the default branch's head, cached per head. One that fails there is shown as waiting on the default branch, the way red CI inherited from it is today, and one inbox item says which gate is broken. It never goes to a builder, never fails an item and never counts toward the pause. A gate whose command is missing or times out is handled the same way. Without this, every builder would spend its rounds on failures it didn't cause, and three such items in a row would pause the loop.

**How the guard reads the default branch** (settled 2026-11-29, before phase 2). It reads lazily: only when a gate fails in a builder's turn, once per project and head of the default branch, with concurrent callers waiting for the one result.

1. A gate that names a CI check (`ciCheck`) takes that check's result on the head: failed there means red on the default branch, passed there means the failure is the builder's own. Nothing runs locally. While that check still runs, the guard waits up to the CI grace period before falling back.
2. Otherwise the gate runs in the guard's worktree: one per project, at `<home>/wt/<project>/` beside the session worktrees, never the user's checkout. The runner creates it once and moves it to each new head in place, re-running the project's setup only when the setup commands changed or a lockfile changed anywhere in the tree since the head setup last finished at. It is never moved or removed while a check runs in it. A reading taken at a newer head than the one asked about is kept under the head it was taken at, and the gate is read again for the head asked.
3. While the guard waits or reads, the building step treats it as a check run in flight: no reminder and no idle failure.

When the guard can't run (setup failed, the runner is away or too old to know the command, setup not yet reviewed, a sandboxed session), the failures go to the builder as usual, an item that then stops at the round cap stops as an infrastructure failure that counts toward no pause, and one inbox item says why. After two items in a row stop that way, the project starts no new builds until the guard works again or a person clears that inbox item.

**Fresh rounds per revise round.** A revise message comes from the factory, so each revise round gets its own rounds, as the count works today.

**No pull request on red.** `create_pull_request` already asks the factory first (`assertMayOpenPr`). It also refuses while the builder's latest turn gates failed, with the failing gate named.

### 5.4 Why not a git pre-commit hook

A hook file is the obvious trigger, and the wrong enforcer here:

- The agent being checked can skip it (`git commit --no-verify`) or edit it.
- Git keeps hooks in the shared `.git` folder by default, so a hook installed for a worktree also runs for the user's own commits in their checkout.
- Only some providers let CodeFactory see a command before it runs, so a commit-time check can't be promised for all of them.

The three points above are all under the server's control and work the same on every provider. A project that already has hooks keeps them; they are simply not what CodeFactory relies on.

### 5.5 Diff rules

A linter judges the code. It doesn't see what the agent changed to make the linter pass. These rules read the added and removed lines of the pull request and are plain code in the server, with unit tests:

| Rule | Finds |
|---|---|
| New suppression | Added `eslint-disable`, `oxlint-disable`, `biome-ignore`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck` |
| Tests switched off | Added `.skip`, `.only`, `xit`, `xdescribe`, `test.todo`; deleted test files |
| Gate config weakened | A change to a lint, TypeScript or test-runner config file |
| Placeholder | Added "not implemented", "TODO: implement" and the like outside tests |

- **A finding goes back to the builder.** It fails the `diff_rules` merge check, which starts a revise round like any failed check: the builder removes the shortcut, or fixes what it was hiding. Nothing waits on a person.
- **Only a person can allow one.** The allowance is recorded on the item with who allowed it and why, like `largeChange` today, and shows on the rail. A builder that still has the finding when its revise rounds run out stops with its pull request open, as any item does; **Allow** and **Retry** are its actions.
- **Where the lines come from.** GitHub's per-file patches, which the factory already reads for a pull request's fingerprint (`diff-key.ts`). GitHub sends no patch for binary or very large files; the rule says those were not checked.
- **What stays with the reviewer.** Comments that restate the code, needless abstractions, defensive checks nobody asked for. Code can't judge those; the reviewer's brief asks about them by name.

### 5.6 Merge checks

| Check | Today | Proposed |
|---|---|---|
| `gates` | (new) | Every `pr` gate passed on the head, or is red on the default branch too (§5.3). Skipped when the project defines none |
| `diff_rules` | (new) | No finding, or each one allowed by a person |
| `test_results` | A heading or attached output | A `tests` gate passed on the head. The heading still counts in a project with no `tests` gate |
| `security` | `auditCommand` and the reviewer's concerns | `security` gates and the reviewer's concerns. `auditCommand` is read as a `security` gate, so existing settings keep working |

### 5.7 A gate preset for TypeScript projects

Ground truth (§6) proposes these when it finds a TypeScript project. Nothing is installed or switched on without a person applying it.

| Tool | Stage | Covers | Licence |
|---|---|---|---|
| Oxlint 1.95 | turn | Correctness and style rules, type-aware rules, complexity and size limits | MIT |
| The project's type check | turn | Types | (the project's own) |
| The project's tests | pr | Behaviour | (the project's own) |
| ESLint with `eslint-plugin-sonarjs` 4.2 and `eslint-plugin-security` 4.2 | pr | Sonar's bug, code-smell and complexity rules; hard-coded secrets; Node security patterns | LGPL-3.0, Apache-2.0 |
| `jscpd` 5.4 | pr | Copy-paste across files | MIT |
| `knip` 6.49 | pr | Unused files, exports and dependencies | ISC |
| The package manager's audit | pr | Known vulnerable dependencies | (the project's own) |

- **TypeScript versions.** `eslint-plugin-sonarjs` and `typescript-eslint` declare support for TypeScript below 6.1. On newer TypeScript the preset leaves the ESLint row out and says why. Oxlint's type-aware rules run on newer TypeScript.
- **Licence.** The Sonar plugin is LGPL. It is a development dependency of the project being built and run as a command. None of its code is copied into CodeFactory, which is MIT.
- **Why Oxlint every turn.** It is fast enough to run after each turn. The slower tools run once per head.
- **What this doesn't replace.** A Sonar server's history and dashboards, coverage thresholds (the test runner's own setting), and analysis that follows user input across files.

Versions and licences are from the packages' registry metadata on 2026-11-29. Nothing was installed or run for this document.

### 5.8 Keeping gates honest

- **Commands** are frozen from the project's own folder, as checks are today.
- **Tool configs** live in the worktree, where the builder can edit them. Two guards: the "gate config weakened" diff rule, and ground truth proposing those files as protected paths, so a change to them is escalated to a person like any protected area.
- **`.codefactory/project.json`** is already always protected: a change to the gates themselves never merges by itself.

## 6. Ground truth

### 6.1 What exists today

- `detectProject` reads the git root, the remote, the branches and the package manager, and suggests a setup command. It reads nothing else about the codebase.
- The context library (`.codefactory/context/`) is written by people. Drafts wait in `.codefactory/context-drafts/`, which nothing reads for a brief, until a person approves them.
- A dark factory's scout reviews the app against the vision, round after round. It records nothing about what the codebase is.

### 6.2 The first run

When a project is first switched to a factory mode, and whenever a person asks (**Survey the project**), two things happen:

1. **A scan, in code.** It reads the manifests and config files: languages and TypeScript version, workspaces, scripts, the linters and test runner present, CI workflows, where tests live. The result is a `ProjectFacts` record and a proposed gate list (§5.7 for TypeScript). No model is involved, so the same repository always gives the same facts.
2. **A survey, by an agent.** One Read-only session (the surveyor) writes a few documents: the architecture map, the conventions the code follows, how to run and test it, and what it could not work out. They are saved as context drafts.

Both land on a **Ground truth** page for the project:

- **Facts** are shown as found, with the file each came from.
- **Proposed gates** have **Apply**, which writes `checks` into `.codefactory/project.json` in the project's folder at the person's request. Committing the file is theirs, as for every file in `.codefactory/`.
- **Drafts** are approved or rejected one by one, through the existing draft review.

### 6.3 Rules

- **It never blocks the factory.** A project without approved ground truth still runs. Its interviews find less in context, so they end with more assumptions, and the page says so.
- **Text from an agent reaches no other agent before a person approved it.** That is the drafts folder's existing rule, kept.
- **It goes stale.** Each document gets `reviewEveryDays`, so the existing overdue marking and the Context review automation apply. The scan runs again when the manifests change on the default branch, and shows what changed.

## 7. Clarify

### 7.1 What exists today

- The Analyze step ends with one of four decisions (`FactoryAnalysisReport`): `implement`, `already_done`, `needs_info`, `out_of_scope`. `needs_info` stops the item as rejected, with a comment on the issue; a person retries it later.
- The builder writes the spec and the acceptance criteria itself. Its brief says not to stop and ask, and to state what it assumed.
- In a dark factory a question gets a fixed answer at once (`UNATTENDED_ANSWER`): decide from the vision and record the decision.
- A question card (`UserQuestion`) already has options, multi-select, free text and typed answers. `ask_user` asks one question and waits four minutes.
- Spec approval already holds an item without an agent slot, a nudge or room under the open pull request limit (`spec-approval.ts`).

### 7.2 The interview

`factory_submit_analysis` gains an interview. The analyst still decides `implement` (or the new `plan`, §8), and now also hands in:

- **A checklist**, one entry per topic. Each topic is addressed in one of three ways: a question, "settled" with a source, or "not applicable" with a reason. The server refuses an analysis that leaves a topic out.

  | Topic | Asks |
  |---|---|
  | Out of scope | What this must not do or change |
  | Edges | Empty input, limits, repeated or simultaneous use |
  | Failure | What a person sees when it goes wrong |
  | Surface | What a person opens, sees or types to use it |
  | Compatibility | Existing behaviour, data or API that must keep working |
  | Proof | How each criterion will be shown to hold |

- **Questions.** Each has options, whether it is **blocking** (the work can't sensibly start without it), and a **suggested answer with its source**: a context document, a section of the vision, a ground-truth fact, a file in the repository, an earlier answer in this project, or none.

Code checks that each cited source exists (the document's slug, the file's path, the vision's section). Whether the source really supports the answer is the analyst's judgement, and later the reviewer's. The record always shows which answers a person gave and which came from context.

### 7.3 The form

The interview is a page (`/projects/:id/factory/:itemId/interview`), linked from the item's card, its inbox item and its rail.

```
#140  Export invoices as CSV                     3 questions · 1 blocking

 1  Which columns does the export have?                        blocking
    ( ) The columns of the invoice table        suggested · context:
    ( ) Every field of an invoice                 invoices/list-view
    ( ) Other: [                          ]
    [ Use the suggestion ]

 2  What does an empty list export?
    ( ) A header row only                       suggested · no source
    ( ) Nothing: the button is disabled
    [ Use the suggestion ]

 [ Answer the rest from context ]                          [ Submit answers ]
```

- **Each question** can be answered by picking an option, typing an answer, or taking the suggestion.
- **Answer the rest from context** fills every unanswered question that has a sourced suggestion, and leaves the rest open.
- **Each answer records who gave it**: you, the Assistant, context, or an assumption.

### 7.4 Automated Workflow: ask on the issue, wait, then assume

1. **Posted once.** The questions go on the issue as one numbered comment: each with lettered options and the suggested answer, and the time at which the factory will proceed.
2. **The item waits at Clarify**, held the way a pending spec is: no agent slot, no nudge, no room under **PRs open at most**, and it doesn't hold a drain.
3. **Two ways to answer.** The form, or a reply on the issue from a trusted person (`isTrustedCommenter`: write access, a trusted author, or CodeFactory's own account). `1: B` and `2: a header row only` are read by code. A looser reply is mapped by the utility model, and the reading is shown back on the form and in a comment ("Understood as: 1 B, 2 A"), so a misreading is visible before work starts.
4. **It resumes itself** once no blocking question is open.
5. **It doesn't wait forever.** After `interviewWaitHours` (24 by default) every open question becomes an assumption: the suggestion when it has one, otherwise the analyst's best answer marked "no source". The issue is told, and the digest lists items waiting and the hours left.

### 7.5 Dark factory: answered from context at once

The interview runs the same way, and nothing waits. Each question takes its suggestion. A suggestion with a source is recorded as answered from context; one without is recorded as an assumption. Every assumption on a blocking question is flagged for the user at high priority, as `needsHuman` decisions are today, and the work carries on.

### 7.6 Assumptions

An assumption is an answer nobody confirmed and no source supports. They are kept on the item and shown in five places:

- **The pull request.** The server adds an **Assumptions** section to the description itself, in `pullRequestBody`, where it already adds `Fixes #N`. It doesn't depend on the agent remembering. Each entry gives the question, the assumed answer and what it rested on. A planned feature's one pull request lists them all.
- **The issue**, as a comment when they are made.
- **The item's rail**, as a gate passed on an assumption (◐), with **Answer now**.
- **The daily digest.**
- **The reviewer's brief.** The reviewer checks the code matches the assumptions. Whether they were right stays with the person.

Two more rules:

- **Spot-check.** A merge built on an assumption is always put on the spot-check list (a new reason beside `sampled`, `untrusted_author` and `large_change`). Spot-checks hold nothing up.
- **A late answer.** While the pull request is open, the answer goes to the builder as a revise round. After the merge it becomes a follow-up issue, linked to the pull request.

The suggestions are written by the analyst in the same turn as the questions. Answering from context therefore costs no further model call; only a loosely worded reply on the issue costs one call to the utility model.

### 7.7 Mechanical work

Added 2026-11-29, at the owner's request. Some features are mechanical: a rename, a dependency bump, a move of files, a change applied the same way in many places. There is nothing to ask and nothing to plan, so the interview and the plan would only cost time and tokens.

- **What it skips.** Clarify and Plan. The analyst hands in no checklist and no questions, and can't decide `plan`. Both steps stay on the item's rail, marked Skipped (§4.3), so the rail says they were left out and never that they passed.
- **What it keeps.** Analyze (does it exist already, does it fit the vision, the spec and its criteria), turn gates, `pr` gates, diff rules, the independent review and every merge check. Gates are what make cheap work safe, so none of them is relaxed. Spec approval, where it is on, still applies.
- **Who marks it.** A person: on the item before it starts, or with the `codefactory-mechanical` label on the issue. The label is read only on work the factory already takes on; like every label, it grants no trust. Whether the analyst may also propose it is open (§14).
- **When it turns out not to be.** The analyst can hand the mark back: it decides `needs_clarify` with a reason, the mark is cleared, and the item runs the ordinary feature flow from Clarify. A mechanical item whose pull request goes over the size limit stops as any item does (§8.1); it is not split into parts by itself.
- **Recorded.** The item keeps who marked it and when. The pull request says "Marked mechanical by @login: built without an interview", and the scorecard counts mechanical items apart, so their first-pass rate can be compared with the rest.
- **Models.** A mechanical item counts as small work for the tiers of §15.4.
- **Bugs and docs changes** have no Clarify or Plan step, so the mark changes nothing for them.
- **In Assisted and Manual** a session's work skips Clarify unless it starts from an issue (§16.4). For one that does, the same mark on the issue or in the new-session form skips Clarify and Plan.

### 7.8 As built in phase 4

Built 2026-12-01. §7.1 to §7.7 hold, with these details settled while building:

- **Order.** Analyze, then Clarify, then the spec's approval when that is on. The spec comes with the questions; the builder gets the answers with its Implement step and follows them where they differ, and an approver sees the answers beside the spec.
- **`needs_info`** carries at least one blocking question. The item waits at Clarify, then the analyst is asked to analyze again with the answers (its interview stands; no new one). A second `needs_info` is refused.
- **Only blocking questions hold.** With none, the questions are posted and the work goes on at once; unanswered questions take their suggestions (from context when sourced, otherwise an assumption). The same happens to non-blocking questions when the last blocking one is answered.
- **Sources.** `context` and `ground_truth` name context library documents (ground truth under `ground-truth/`, where phase 3's approved drafts land; facts are not citable until the branches meet). `vision` is a heading of the vision file, `file` a path in the builder's worktree read through its runner (`fs.stat`), `answer` an earlier item's question answered by a person or from context.
- **Not CodeFactory's own account.** A reply from the account CodeFactory posts as never answers, unlike §7.4's list: the agents' `gh` signs in as that account on the machine, so an agent's comment would read as a person's answer. That person answers on the form; other trusted people still answer on the issue, and the posted comment says so.
- **Replies** are read from the loop, at most once a minute per waiting item, comments after the last one read. Each read passes GitHub's `since` (the newest update time read so far, `Interview.repliesSince`, or the time the questions were posted), so it doesn't page through the whole conversation; the id filter stays, since `since` matches edits too. CodeFactory's own interview comments carry a marker and are skipped. A reply read by code is not said back; one read by the utility model is.
- **Late answers.** "Answer now" replaces an assumption or an answer from context. While the work is open the builder gets a revise message (queued, outside the agent-slot accounting); after the merge a follow-up issue is filed. Issue replies after Clarify closed are not read.
- **Spot-checks.** `assumption` is always included while spot-checks are on; a share of 0 turns it off with the other always-included reasons.
- **The mark.** Set on the item while it is a candidate or queued; the label is read when its build starts. `needs_clarify` clears it and keeps the record. The mark skips Clarify only: Plan comes with phase 5.
- **Assisted and Manual.** A rule in the agent's system prompt for a session that starts from an issue: clarify a feature with one `ask_user` question before building, unless the issue carries the mechanical label. No server-side checklist there, and the mark in the new-session form is not built.
- **Not built.** The scorecard's separate count of mechanical items. The session flow's Clarify state on the session rail was built on 2026-12-01 (§16.5).

## 8. Planned features

A feature too large to build and review in one go is built in ordered parts on one branch and merged as one pull request. The default branch gets the whole feature or none of it, and a revert undoes all of it.

### 8.1 What exists today

Read in the code:

- **No links.** Nothing in the factory contracts links one item to another, apart from a revert to the merge it undoes.
- **Size.** A pull request over `maxChangedLines` (5,000 by default) fails the size check: the item stops and the Assistant is woken to split the work by hand or allow it.
- **Open pull requests.** **PRs open at most** defaults to **Agents at once** (2). Every open factory pull request counts.
- **Spend.** The per-item cap counts every session of the item.
- **Conflicts.** A pull request still conflicting after three requests to rebase is rebuilt from scratch, once. After that it is stuck.
- **Revise rounds** are counted per item: 2 by default.
- **The scout** is told to file only work that fits one pull request.

### 8.2 The plan

The analyst may decide `plan` when the work is too large to build and review in one go. A person or the Assistant can also ask for a plan. The analyst hands in an ordered list of 2 to 8 parts with `factory_submit_plan`:

| Field of a part | Meaning |
|---|---|
| Title and summary | What this part delivers, in a few sentences |
| Criteria | Which of the feature's criteria it owns |
| Proof | The test or command that shows each of those criteria holds |
| Expected files | Where the change is expected to land. A hint for the reviewer and for scheduling, not enforced |

- **The feature's criteria get stable ids** (C1, C2, …), so parts and the final check can refer to them.
- **The order is the list.** Each part builds on the ones before it. There is no dependency graph, since nothing is built side by side.
- **Risk first.** The brief asks for the least certain piece to come early, so a wrong approach shows before most of the work is done.

### 8.3 What code refuses

| Rule | Why |
|---|---|
| A criterion of the feature that no part owns | It would never be built |
| A part that owns no criterion | Nothing to check it against |
| Fewer than 2 parts or more than 8 | One part is an ordinary feature; more than 8 should be two features |

With **Approve specs before building** on, the plan waits for a person exactly as a spec does, and the approval page shows the number of parts and the spend cap that will apply (§8.6). In a dark factory it is approved at once.

### 8.4 Building in parts

One item, one branch, one pull request, one builder session and one reviewer session.

1. **The loop sends the builder one part**: its criteria, its proof and its expected files.
2. **The builder implements it.** Turn gates run after its turn, as for any build. It commits and pushes. The first part opens the pull request as a draft.
3. **`pr` gates and the diff rules** run on the new head.
4. **The reviewer reviews that part only**: the commits since the head it last approved, against the part's criteria. The factory already asks for this kind of scoped look when new commits follow an approval (`git range-diff`).
5. **Approved:** the part is done and the loop sends the next one. **Changes requested:** a revise round, up to 2 per part.
6. **After the last part:** Accept (§10), then the merge (§8.8).

Three rules keep this cheap and restartable:

- **Progress is on the item, not in a conversation.** The plan, each part's state and the head each part was approved at are stored on the item. If the builder's session is lost, a fresh builder on the same branch is sent the current part, the way an integrator takes over a pull request today.
- **Sessions are compacted between parts.** Before the next part, a builder or reviewer whose context has grown is compacted first, as the scout and its area reviewers are between rounds (from 60,000 tokens, or half the window). A provider that can't compact on demand carries on as it is.
- **A part's review waits on gates, not on CI.** CI must be green on the final head before the merge. Waiting for a full CI run after every part would stretch the build for no added safety, since nothing merges until the end.

### 8.5 Keeping the branch mergeable

A branch that lives for many parts drifts from the default branch. Left alone, it would meet all its conflicts at the end, and today's answer to a pull request that keeps conflicting is to rebuild it from scratch.

- **Brought up to date at every part boundary.** Between parts the factory asks GitHub to update the branch (update-branch, no agent), as the merge queue does today. Conflicts are then small and found early.
- **A conflict goes to the builder** before the next part starts, as a rebase request does today. It is not a revise round.
- **Never rebuilt from scratch.** A planned feature with a part built is not rebuilt after three failed requests. It stops as stuck for a person, with its pull request and every built part kept.

### 8.6 The limits, adapted

| Limit | Today | For a planned feature |
|---|---|---|
| **PRs open at most** | Every open factory pull request counts | Counts as one. At most one planned feature is in flight per project (a fixed rule, not a setting), so small work keeps flowing beside it; a second one waits in the queue and says so |
| Size | 5,000 changed lines per pull request | The approved plan is the allowance. Each part is held to the limit instead |
| Per-item spend cap | One allowance per item | The allowance times the number of parts, shown when the plan is approved |
| Revise rounds | 2 per item | 2 per part |
| Turn-gate rounds | (new) 3 per build or revise turn | The same, per part |
| Drain (**Finish current work, then stop**) | Work in flight runs to its end | Stops at the next part boundary. The work is on the branch and resumes later |
| Spot-checks | A sampled share of automatic merges | Always picked: it is a large change by definition |

### 8.7 Stops and resuming

- **A part runs out of rounds:** the feature stops with its pull request open, like any item. Its card says where ("Stopped at P3: tests still fail after 3 rounds"), and **Retry** resumes at that part with fresh rounds. The parts already approved are kept.
- **The plan was wrong:** a builder that can't build its part as planned finishes `blocked` with the reason. A person or the Assistant asks for a revised plan, which may change only the parts not yet built. The mechanism for that is the least designed piece here and comes last in phase 5.
- **A person steps in:** they can push to the branch, as on any factory pull request. New commits are reviewed like any other.

### 8.8 The merge

When the last part is approved and Accept has passed, the pull request is marked ready for review. With CI green on its final head it joins the merge queue like any pull request and is squash-merged once, or waits for a person when auto-merge is off.

CI on the default branch is watched afterwards as for any merge. A regression reverts the whole feature in one automatic revert, and the feature goes back to its builder once, as reverted work does today.

### 8.9 As built in phase 5

Built 2026-12-01. §8.1 to §8.8 and §10 hold, with these details settled while building, and §8.7's "The plan was wrong" as reviewed and approved the same day (below).

- **Two calls.** The analysis decides `plan` with the spec, the criteria and the interview; after Clarify the analyst submits the parts with `factory_submit_plan`. Criteria are numbered C1, C2, … by position. `validatePlan` also requires a proof for each criterion a part owns, and refuses proof of one it doesn't.
- **Approval.** The spec's approval covers the plan: one decision, after the plan is submitted, with the parts and the spend cap (the per-item cap times the parts) on the page. A request for changes sends the analyst back to its analysis, and the plan is proposed again.
- **One in flight.** Checked when Part 1 would start: a second plan waits at Plan with a note, holding no agent and no room.
- **A part's review** goes through the reviewer's re-review path: at a part boundary the verdict is cleared, revise rounds restart, and the reviewer is asked about the part's commits since the previous part's approved head (`git log --no-merges <head>..HEAD`). Its first brief has a section on the part.
- **What a part waits on.** Gates, diff rules, the review with its tests and security pass, the size allowance and merge conflicts. CI, test results, screenshots and protected paths read "Checked on the final head, after the last part" until Accept passes.
- **Size.** Each part is held to the limit by itself: its change from the head it started at to the head it pushed, one GitHub compare per head (`compareLines`), kept per item and head, leaving out files the default branch brought in through an update. Over the limit, the size check fails as for any item. The pull request as a whole stays held to the limit times the parts built so far, as a backstop.
- **A part with nothing pushed** (the PR's own change, `diffKey`, unchanged since the part started) goes back to its builder and is sent again, three times at most.
- **A lost builder:** an integrator takes the pull request over with the current part (`IntegratorTask` `part`) and becomes the item's builder.
- **Accept** is a tool of its own, `factory_submit_acceptance`, for the same reviewer; the verdict on every review (§9) is unchanged. The loop settles it: a fix part per round (at most two, then the item fails on its checks), a person's confirmation on the item page (`POST .../acceptance`, inbox kind `acceptance`, need `confirm_acceptance`) in an Automated Workflow, a high-priority inbox item in a dark factory. Accepted, the draft is marked ready through GitHub's `markPullRequestReadyForReview`.
- **Drafts.** `create_pull_request` opens a planned feature's pull request as a draft until Accept passes, whatever the agent asks.
- **Spot-checks.** A planned merge is set aside under the existing `large_change` reason.
- **Stuck, not rebuilt.** After three requests to rebase, a feature with an approved part stops as stuck instead of being rebuilt.
- **The rail.** The feature flow has Plan and Accept steps, Skipped for a feature built in one go or marked mechanical; Implement, Gates and Review name the part being built.
- **Assisted and Manual.** A prompt rule for a session that starts from an issue: plan a feature too large for one go and build nothing until the user approves the plan in one `ask_user` question. No server-side plan there.
- **The plan was wrong (§8.7).** A builder that finishes `blocked` on its part stops the resends: the feature waits as "Plan needs revising" (`FactoryPlan.blocked`, the `revise_plan` need, inbox kind `plan_revision`), holding no agent and no room. Only a blocked part or a request (a person's, `POST .../plan/revise`, or the Assistant's, `factory_revise_plan`) leads to a revision; a dark factory asks once per feature by itself, flagged, and a second blocked part waits for a person. The analyst gets a Revise plan step and resubmits only the parts not approved with `factory_submit_plan`; `validatePlanRevision` keeps the approved parts, requires the new ones with them to own every criterion with proof within 8 parts, and refuses changed criteria. New parts get fresh ids. The revision waits for approval like the first plan, and the first new part's review starts at the last approved head, covering what the blocked part pushed; nothing is reset. Its turn counts against the spend cap and waits while the loop is paused. At most two revisions (`FactoryPlan.revisions`); a further request or blocked part stops the feature for a person as stuck.
- **Not built.** Per-part rows in the scorecard; Accept asked again after a person pushes to an accepted pull request (the reviewer's re-check of new commits still applies); a revision in the mock client.

## 9. Smaller changes to build and review

- **Unmet criteria reach the builder.** The revise message (`fixPrompt`) carries the failed checks and the reviewer's summary but not which criteria were not met. `lateReviewPrompt` already lists them. The revise message should too.
- **A verdict per criterion needs evidence.** The reviewer's entry per criterion gains an `evidence` field and a third state, `unverifiable`. An approval is refused while any criterion is not met or unverifiable. I did not check whether an approval with an unmet criterion is refused today.
- **A second reading is a question.** A builder that finds two readings of its spec asks the Assistant one precise question with the readings, and doesn't pick one silently. In a dark factory the answer is recorded as an assumption and joins the pull request's list.
- **A bug's reproduction can be run.** `factory_report_reproduction` gains an optional `verify` command. The server runs it through `check.run` before the fix (it must fail) and on the pull request's head (it must pass). Without one, the step works as today.

## 10. Accept

Each part is reviewed against its own criteria. Accept checks the feature as a whole against the criteria it started with, **before** anything merges.

It is the reviewer's last verdict, not a new session. The reviewer has read every part, so it is asked once more, on the final head:

1. **One verdict per criterion of the feature**: met, not met or unverifiable, each with evidence (a command and its output, or a file and line). Code refuses a verdict that leaves a criterion out.
2. **The interview's answers and assumptions** are in its brief, so it checks the code against what was agreed.

The outcome:

- **Every criterion met:** the pull request goes on to the merge (§8.8).
- **A criterion not met:** a fix part is added to the same pull request and built like any part. At most two rounds of fix parts; after that the feature stops for a person, with its pull request open.
- **A criterion unverifiable:**
  - In an Automated Workflow it waits for a person, who confirms it or asks for a fix.
  - In a dark factory it is flagged at high priority, the merge goes ahead and is put on the spot-check list. This follows the rule already agreed for assumptions: proceed, and say so plainly.

A feature built in one go has no Accept step: its review already covers the whole change.

## 11. What changes in the code

Every path below exists today unless marked new. Changes to files I did not read in full (`intake.ts`, `recover.ts`, `status.ts`, `drain.ts`, `size.ts`, the Floor) are estimates.

### 11.1 Contracts (`packages/contracts/src`)

| File | Change |
|---|---|
| `factory-flows.ts` (new) | The flows as data, `gateTrail`, the gate states |
| `factory-pipeline.ts` | `PipelineStep` gains `clarify`, `plan`, `gates`, `accept`; `pipelineStep` derived from the flows; analysis and reproduction reports gain their new fields |
| `factory-interview.ts` (new) | `Interview`, its questions, answers, sources and the checklist topics |
| `factory-plan.ts` (new) | `FactoryPlan`, its parts with their states, and `validatePlan` (pure) |
| `factory-gates.ts` (new) | `GateResult` per head, diff-rule findings and allowances |
| `factory-api.ts` | `FactoryItem` gains `interview`, `plan`, `gates`, `allowances`; `gates` and `diff_rules` merge checks; `interviewWaitHours` in the tuning; the verdict's per-criterion evidence and its `unverifiable` state |
| `project-config.ts` | `ProjectCheck` gains `name`, `kind`, `stage` |
| `factory-needs-you.ts` | The three new needs |
| `factory-spot-checks.ts` | The `assumption` reason |

Each gets JSDoc and a round-trip test, as the conventions require. New fields have defaults, so stored items still parse.

**No new stage, source or table.** A planned feature is one item that moves between building and verifying once per part, as an item does today for a revise round. **No migration is expected:** a factory item is stored whole as JSON in `factory_items.item`, and `factory.item.updated` carries the whole item. Where the project's facts are kept (on the loop record, or an event of their own) is decided in phase 3.

### 11.2 Server (`apps/server/src`)

| File | Change |
|---|---|
| `services/factory/sessions.ts` | Builders start with the checks loop on for `turn` gates |
| `services/factory/progress.ts` | The building step waits on a check run, sends no reminder while gates fail, and treats the round cap as a gate failure |
| `services/sessions/checks-loop.ts`, `checks.ts` | Run only the gates of a stage; skip an unchanged worktree; stop early when a round changes nothing; tell the factory a run or its message is in flight. These run for every session, so the change reaches Assisted and Manual sessions on purpose (§16.3) |
| `services/sessions/` (session flow, new module) | The session flow of §16.4: which step a session's work is at, the round cap turned into a stop with an inbox item, the default review |
| `services/factory/gates.ts` (new) | Run `pr` gates per head, record them, and read each gate on the default branch's head |
| `services/factory/diff-rules.ts` (new) | The diff rules, pure, over GitHub's patches |
| `services/factory/checks.ts`, `verify.ts` | The two new merge checks; `test_results` and `security` read gate results; a part's review without CI |
| `services/factory/interview.ts` (new) | Hold, answer, time out, assume; the inbox item |
| `services/factory/interview-replies.ts` (new) | Read answers from trusted issue comments |
| `services/factory/pipeline.ts` | `submitAnalysis` takes the interview and the `plan` decision |
| `services/factory/plan.ts`, `parts.ts` (new) | Validate a plan; send the next part; compaction and update-branch at part boundaries; Accept |
| `services/factory/failures.ts`, `reviewer.ts` | Revise rounds per part; the reviewer asked about one part's range |
| `services/factory/item-budget.ts`, `size.ts`, `wip.ts`, `loop.ts`, `drain.ts`, `rebase.ts` | The adapted limits of §8.6; one planned feature at a time; no rebuild from scratch |
| `services/factory/agent-choice.ts`, `reviewer-choice.ts` | A model per step from the project's tiers, with escalation (§15.4) |
| `services/factory/prompts.ts` | The analyst's, builder's and reviewer's briefs; unmet criteria in the revise message |
| `services/github/pull-requests.ts` | The Assumptions section in `pullRequestBody` |
| `services/projects/detect.ts`, `services/factory/ground-truth.ts` (new) | The scan and the survey |
| `mcp/tools/factory/` | `factory_submit_plan`; the changed inputs of the analysis, reproduction and review tools |
| `routes/factory.ts` | Routes for the interview, the plan, allowances and ground truth |

### 11.3 Web (`apps/web/src`)

| File | Change |
|---|---|
| `components/factory/pipeline-diagram.tsx`, `factory-view/step-trail.ts`, `stages.ts` | Derived from the flows; the Preparing stage; gate marks on cards |
| `components/factory-view/item-sheet.tsx`, `routes/factory-item.tsx` | The gate rail and the part strip |
| New lazy routes | The interview form and the ground-truth page |
| `components/factory-view/need-actions.tsx` | Actions for the new needs |
| ~~`components/factory-view/floor/`~~ | ~~The interview desk, gate arches and part counts (phase 6)~~ Dropped 2026-12-01: the Floor was removed (§4.7) |
| Session view (thread header and the session's pull request in the GitHub panel) | The gate rail for a session's work, from phase 2 (§16.5) |
| `lib/api/mock/fixtures/` | The new fields in the mock client |

New pages are lazy routes, so the entry chunk test keeps passing.

## 12. Phases

Each phase is useful by itself and ends with `pnpm typecheck && pnpm lint && pnpm test` passing. Tests are unit tests for the pure pieces named below; no end-to-end suites are added.

| Phase | Ships | Behaviour change | Tested |
|---|---|---|---|
| 1. Flows | `factory-flows.ts` with a mode-neutral `gateTrail` input; the diagram and trail derived from it; the gate rail showing today's factory steps | None | `gateTrail` for every stage of every flow |
| 2. Gates | Gate fields; turn gates for every agent session that changes its worktree, in every mode; `pr` gates on any session's pull request; the gate read on the default branch; diff rules; allowances; the session flow's gates and the rail in the session view (§16); model tiers per step with escalation, off until measured (§15.4) | Every agent's code, in the factory and in Assisted, is held to the project's checks; shortcuts in a diff go back | Diff rules; results per head; the building step with a check run in flight; a gate red on the default branch; a session's round cap becoming a stop; the tier chosen per step and the one escalation |
| 3. Ground truth | The scan, the survey, the page, the TypeScript preset | A new project gets proposed gates and drafts | The scan on fixture folders |
| 4. Clarify | The interview, the form, issue replies, the wait, assumptions in the pull request; the mechanical mark (§7.7) | Features ask before building; `needs_info` no longer stops an item; a feature marked mechanical skips the interview | Checklist validation; reply parsing; the wait; the Assumptions section; the mark skipping Clarify and Plan and being handed back |
| 5. Planned features | Plans, parts on one branch, per-part review, the adapted limits, the part strip, Accept | Large features are built in checked parts and merged once | `validatePlan`; part progress and resume; per-part rounds; the adapted limits; verdict completeness |
| ~~6. The Floor~~ | ~~The Floor's additions~~ | ~~None~~ | ~~None beyond the existing scene tests~~ **Dropped by the owner on 2026-12-01.** The Floor mode itself was removed from the Factory view (§4.7). |

Phase 2 comes before phases 4 and 5 on purpose: gates are what stop a mistake early, and a planned feature builds each part on the one before.

Phases 3, 4 and 5 each cover Assisted too, as §16.4 describes: ground truth runs in any mode, Clarify asks you in the session, and a planned session's plan always waits for your approval.

Each phase that changes what users see adds a changelog fragment in `changes/` and updates `docs/software-factory.md` and `docs/factory-loop.md`.

## 13. What doesn't change

- **The event log and projections.** State stays in events and their projections. No state files are added to the user's repository beyond `checks` in `.codefactory/project.json`, which exists today.
- **One issue, one item, one pull request.** A planned feature is still that, so the merge queue, main watch, automatic reverts, infrastructure recovery, lessons, the scorecard and spot-checks need no rework.
- **Trust.** Only trusted authors' issues are taken on, and only trusted people's replies answer an interview. Work let in from an untrusted author is still never merged automatically.
- **Protected areas.** `.codefactory/` stays always protected, so neither the gates nor approved context can be changed by a merged pull request nobody read.
- **Controls.** The daily budget, the pause on repeated failures and the kill switch apply as they do now. §8.6 lists the limits a planned feature adapts.
- **Honest capabilities.** Nothing here branches on a provider. The points where gates run are the server's own, so they hold on every provider; compaction between parts is used only where the provider offers it.
- **Bugs and docs** keep their flows, with gates added.
- **Who merges in each mode.** Assisted and Manual never merge by themselves. Gates decide what CodeFactory shows as ready and what its own merge action accepts, never who merges.

## 14. Risks and open points

| Risk | Mitigation |
|---|---|
| Gates make every turn slower | Only fast gates run per turn; the rest run once per pushed head; none run on an unchanged worktree |
| An existing codebase fails a new linter everywhere | A gate red on the default branch never reaches a builder (§5.3); gates can also limit themselves to changed files through `CODEFACTORY_BASE` |
| Assumptions pile up unread | They are in the pull request, the digest and the spot-check list |
| A wrong plan wastes several parts | The plan can wait for a person; the riskiest part comes early; a stopped feature keeps its built parts |
| One large pull request is hard for a person to read | Each part is its own commits and was reviewed alone; the part strip links each part's range |
| A planned feature is slow: its parts are built one after another | Accepted: it is the price of one consistent merge. Small work keeps flowing beside it |
| More waiting states to understand | Each one is a need with a label and an action in **Needs you**, from one definition |
| The factory code grows | New modules stay small and separate (`gates.ts`, `interview.ts`, `plan.ts`, `parts.ts`); the loop gains calls, not logic |

Not yet verified or decided:

- **Marking a draft pull request ready.** `create_pull_request` can open a draft today, and the merge queue's fast path steps aside when GitHub reports a draft. A search of the server found no call that marks a draft ready, so §8.8 needs one added.
- **Draft pull requests and CI.** Whether a project's workflows run on a draft depends on the project. A part's review doesn't wait on CI, so this affects only the final head.
- **Issue replies.** The GitHub sync reports new issue comments and polls about once a minute when idle. I did not read how the factory would subscribe to them, so the delay before a reply is seen is unmeasured.
- **Approvals with unmet criteria.** Whether one is refused today (§9).
- **Sonar's rules through Oxlint.** Oxlint can load ESLint plugins, and marks that support as alpha. Untested, so the preset runs them through ESLint.
- **Analysis across files.** I did not confirm what the open-source Sonar rules cover for flows of user input between files.
- **Where `pr` gates run when the builder's worktree is gone.** Today the audit brings the worktree back (`restoreForAudit`). `pr` gates would do the same; the cost of that is unmeasured.
- **Revised plans.** §8.7 names the rule and not the mechanism.
- **Merges outside CodeFactory.** In Assisted a person can merge on GitHub while gates are red. Whether CodeFactory should publish its gates as a GitHub status check, so branch protection can require them, is undecided (§16.3).
- **The cost of switching models.** Whether a live model switch keeps the provider's prompt cache, and at what context size a switch to a cheaper tier still saves money, is unmeasured for every provider (§15.4). Current prices are checked when phase 2 sets the threshold, not assumed.
- **Gates as a pipeline step.** From phase 2, Gates is a step of the flows and the rail only: its state is read from the item's gate results, and `pipelineStep` never returns it, so a verifying item with pending or failed checks is still reported at Review and the Board and the diagram place every item as before. Making it a real pipeline step belongs to the later phase that reworks the Board (the Preparing stage and "Gates and review", §4.5), which changes what the item's step reports and adds its node to the diagram.
- **Who may mark work mechanical.** A person or a label, as §7.7 says. Letting the analyst propose it would catch more of it, but it is an agent choosing to skip its own interview. Undecided; if allowed, the proposal would wait for a person in Automated Workflow and be flagged in a dark factory.
- **Sessions that only talk.** Many Assisted sessions answer questions and change nothing. Turn gates skip an unchanged worktree, but what counts as a session's "work" for the session flow (§16.4) is not yet pinned down for a session with no issue, pull request or criteria.

## 15. Review: stalls and token use

The design was checked against the rules the factory runs under today, read in `progress.ts`, `checks-loop.ts`, `failures.ts`, `outcomes.ts`, `wip.ts`, `item-budget.ts`, `rebase.ts`, `rebuild.ts`, `reviewer.ts` and `scout-compact.ts`. Nothing was run or measured.

### 15.1 Where work could stall

Each row is a way the first draft, or today's code combined with it, could leave work stuck or stop the loop, and the rule that now prevents it.

| Found | Rule |
|---|---|
| The building step reminds an idle builder at once and fails it after 10 idle minutes; checks run while the builder is idle, and a waiting message ends a check run | The building step waits on a check run and sends no reminder while gates fail (§5.3) |
| At its round cap the checks loop leaves the session idle for good | The factory turns that into a stopped item with the gate's output and **Retry** (§5.3) |
| A gate that is red on the default branch fails every item; three failed items in a row pause the loop | Such a gate never reaches a builder and never counts (§5.3) |
| A diff-rule finding waited for a person to allow it | It goes back to the builder as a revise round (§5.5) |
| An interview nobody answers | The wait runs out and open questions become flagged assumptions (§7.4) |
| A planned feature's pull request would fail the 5,000-line size check at the end | The approved plan is the allowance; each part is held to the limit (§8.6) |
| A spend cap sized for a small item would stop a planned feature part-way | The allowance scales with the number of parts (§8.6) |
| Revise rounds counted per item would run out by the second part | Counted per part (§8.6) |
| A long-lived branch collects conflicts, and after three failed requests the work is rebuilt from scratch | Brought up to date at every part boundary; never rebuilt once a part is built (§8.5) |
| With the open-PR limit at 2, two planned features would stop every new build | One planned feature in flight per project (§8.6) |
| A drain would wait for a whole planned feature | It stops at the next part boundary (§8.6) |
| A builder session lost part-way would lose the feature's progress | Progress is on the item; a fresh builder resumes at the current part (§8.4) |
| Each part's review would wait for a full CI run | A part's review waits on gates; CI is required on the final head (§8.4) |
| An unverifiable criterion would hold a dark factory | Flagged, merged and spot-checked (§10) |

What can still wait on a person, by design: a plan or spec when **Approve specs before building** is on, a feature that ran out of rounds, a stuck conflict, and an unverifiable criterion in an Automated Workflow. Each holds only its own item, holds no agent, and shows in **Needs you**.

### 15.2 Token use

What adds agent turns, and what each buys:

| Added | Cost | Buys |
|---|---|---|
| Interview questions with suggestions | Part of the Analyze turn; no new session | A spec that says what was left unsaid |
| The plan | One turn of the same session | An ordered build with a check after each part |
| A review per part | One reviewer turn per part, on that part's commits only | A fault found before later parts build on it |
| Gate fix rounds | Up to 3 short builder turns per build or revise turn | Failures fixed before a reviewer is asked |
| The ground-truth survey | One Read-only session, once per project | Sourced answers in every later interview |

What keeps the total down:

- **No new sessions for a planned feature.** The analyst is the builder, one builder builds every part, one reviewer reviews them, and Accept is that reviewer's last verdict. The first draft had a builder per part and a separate acceptance session.
- **Compaction between parts** for the builder and the reviewer, where the provider offers it (§8.4).
- **Code does what code can.** Diff rules, plan validation, the project scan, interview holds and reading `1: B` replies use no model.
- **Answers from context cost nothing more.** The suggestions arrive with the questions (§7.6).
- **Gate output sent to an agent is capped**, as today: the end of each failing check's output, 2,000 characters each and 12,000 in all.
- **Gates run only when there is something to check** (§5.3).
- **A round that changes nothing ends the rounds.** When the same gates fail with the same output as the round before, the item stops there instead of spending the rounds left.
- **A gate red on the default branch costs no builder turn.**

The caps bound the worst case. Per part, or per item built in one go:

| | Today | Proposed |
|---|---|---|
| Builder turns | 3 (a build and 2 revise rounds) | 12 (each of those 3, plus up to 3 gate rounds) |
| Reviewer turns | 3 | 3 |

So the worst case has four times the builder turns, each extra one a narrow fix of a named failure. The per-item cap still stops an item that spends too much.

Whether the typical cost goes up or down is not known. The intent is that cheap gate rounds replace some revise rounds, each of which also costs a reviewer turn, but nothing here was measured. The scorecard already reports first-pass rate, revise rounds and cost per merge by builder, so phase 2 can be compared before and after on a real project before the later phases are built.

### 15.3 What this revision changed

- A planned feature is one pull request built in ordered parts, not a pull request per part. Child issues, the waiting stage for a parent, dependency scheduling and the per-part scope check are gone.
- Accept runs before the merge, as the reviewer's last verdict.
- One builder session carries every part, compacted between parts. An earlier note proposed a fresh session per part; that would re-read the codebase for every part.
- A diff-rule finding goes back to the builder instead of waiting for a person.
- New rules: a gate red on the default branch, no gates on an unchanged worktree, an early end to rounds that change nothing, and the adapted limits of §8.6.

### 15.4 A model per step

Added 2026-11-29. §15.2 bounds how many turns run; this section is about what each turn costs. Confirmed by the project's owner on 2026-11-29.

**What exists today.** The factory picks a provider and model per role (`FactoryTuning`: `builderModel`, `docsBuilderModel`, `scoutModel`, `reviewerModel`, chosen in `services/factory/agent-choice.ts` and `reviewer-choice.ts`). Each choice is fixed for its role, whatever the item's size or step. The utility model runs side jobs (§7.4 of `docs/DESIGN.md`), sessions carry a reasoning effort, and the daily budget and per-item cap bound spend. The Claude and ACP adapters can change a running session's model. Assisted and Manual sessions have none of the role settings: a session runs on the model it was started with.

**The gap.** With one session carrying an item (§3), Analyze, Clarify, Plan, Implement, every gate-fix round and the reply to a review all run on one model. A narrow fix of a named failure costs as much per token as the turn that planned the feature.

**The idea.** Gates make a cheaper builder safe for work whose result code can check, because code catches its mistakes before a reviewer is asked. So the model follows the step, not only the role:

| Step | Tier | Why |
|---|---|---|
| Analyze, Clarify, Plan | Strong | Judgement, little output; a mistake here wastes every later part |
| Implement, small or well-scoped (docs, a one-part bug, a small expected diff) | Small | Its mistakes are caught by gates, in code |
| Implement, a feature or a planned part | Mid | Where most output tokens go |
| Gate-fix rounds of a factory builder | Small, **open: not built** | A narrow fix of a named failure, with the output in hand. Not built: a gate-fix round stays on the builder's current model, with no switch to small and back. A session a person started keeps its own model here (rule 3) |
| Review, Accept | Strong, on another provider when one is available | The trust step; saving here defeats the design |
| Diff rules, plan validation, the scan, reply parsing | None | Code (§15.2) |

**Tiers, not model names.** A project maps three tiers (`strong`, `mid`, `small`) to a provider and model each, in the factory tuning and, for Assisted and Manual, in the project's settings. Nothing branches on a provider or a model id; a tier left unset falls back to the role's model of today, so a project that sets nothing behaves as now. The existing role settings become the defaults of their tiers.

**Rules.**

1. **Escalate before stopping.** When a factory builder on the small or mid tier still fails its gates at the round cap, it runs once more on the next tier up before the item stops. Built as: one tier up from the tier its implementation is on (a feature on mid, a docs change or a bug on small), skipping a tier that is not set to the next set tier above; with none set above there is no escalation, and the item's stop says so (`SessionChecks.escalationSkipped`). At most one escalation per item (`SessionChecks.escalated`), and the escalated round counts against the item's cap and the daily budget like any other. The model is not switched back afterwards: the round after it that still fails ends the item, and the next step starts from the model it has.
2. **Keep the session when it pays.** A step on another tier switches the running session's model where the provider can do so live (`ProviderCapabilities.liveModel`, set by the Claude and ACP adapters), which keeps the conversation. Switching may cost the provider's prompt cache, so the whole context is read again at the new model's full input price. A provider without `liveModel` stays on the session's model for that step, and the turn records that it did (`kept`). There is **no threshold** yet: until it is measured, a switch is made whenever a tier is set and the provider can. Every switched turn records the context it carried before the switch, and its input cost (cache reads against full price) comes from the usage ledger, so the threshold can be set from real numbers; the UI says a switch can cost the provider's prompt cache. Each turn CodeFactory starts for a step records its step, tier, the tier it ran on and why (`UserInput.tier`: `chosen`, `escalated`, `kept` or `unset`), and the scorecard reads those, never infers them.
3. **The user's choice wins in Assisted and Manual.** The session you start keeps the model you picked, for everything it does: its turns, its gate-fix rounds and its round cap, with no escalation. Tiers apply only to the turns CodeFactory starts as sessions of their own, which for a session you started is the default review (§16.4), whose model is the project's `strong` tier when one is set, else the choice of today. Gate-fix rounds and escalation are the factory's builders' (`FactoryTuning.tiers`). A project's tiers (`Project.tiers`) can be switched off. *(Narrowed 2026-11-30 at the owner's direction: an earlier text sent a person's session's gate-fix rounds to a tier.)*
4. **Small work is small by evidence.** An item counts as small from its type, the analyst's own estimate and the size limit of §8.6, never from a model's say-so alone. *(As built: by type only, a docs change or a bug. The analyst's estimate and the size limit are not read yet.)*

**Measuring.** The scorecard already reports first-pass rate, revise rounds and cost per merge by builder. It gains the same per step and per tier, so a project can compare before and after on real work before the defaults change. No tier is turned on by default until that comparison has been made on at least one real project. *(As built, 2d-iv:)* Group by gains **Tier** and **Step**, read from `UserInput.tier` on the message that started each turn, never from a model's name. By tier: turns and their cost, and the outcomes of the work built on the tier, where an item counts once, under the tier of its last implementation turn; cost per merge is the whole cost of that work, every turn, per merge. By step: turns, cost, how often the one escalation was needed (a step on the strong tier shows none), and the merges. Under it, the turns whose model was switched, each with the context it carried before the switch (`contextBefore`) joined to its cache reads, full-price input and input cost from the usage ledger (`SwitchedTurn`). Turns with no record, or recorded `unset` or `kept`, show under no tier.

**Where it lands.** Phase 2, with the gate-fix rounds that first make a per-step model worth having (§12). *(As built, 2d: the tiers and what a turn records; choosing a step's model; the analyze to implement switch and the one escalation; the scorecard rows; and the settings, below. The escalation is the only gate-fix change: a gate-fix round stays on the builder's model.)*

**Settings, as built (2d-v).** The factory's tiers are under **Agents** in its settings: a switch, **Use models per step** (`tiersEnabled`), and Strong, Mid and Small, each a provider and model or **Not set**, with a line on the escalation and a note, naming the providers that can switch a running session, that a switch can cost the provider's prompt cache. A project in Assisted or Manual has the switch and **only the Strong row**, in **Settings > General**: it reaches only the default review, so Mid and Small would never take effect there. That screen has no prompt-cache note, because nothing switches a running session's model in those modes.


## 16. Every mode, not only the factory

Added 2026-11-29. The owner's requirement: the loops must hold in Assisted mode too. A person merges there, but they merge what an agent wrote, so it has to be held to the same checks, or the changes can't be trusted.

### 16.1 Two layers

- **Gates** (§5) belong to the project and the work, not to the factory. They run in every mode that lets an agent change code: on any agent session's turns that change its worktree, and on the head of any pull request a session opens.
- **Flows** (§3) are the steps around the gates. A factory item follows the flows of §3, driven by the factory loop. In Assisted, a session that carries a piece of work follows the **session flow** (§16.4), driven by the session and by you.

### 16.2 What exists today

Read in `docs/DESIGN.md` §9 on 2026-11-29:

- **Project checks after each turn**, opt-in per session: "Keep going until checks pass" (`Session.checks.untilPass`, `maxRounds`) runs `.codefactory/project.json` `checks` after each turn until they pass or the round cap is reached. It runs in `services/sessions/checks-loop.ts`, shared by every session in every mode.
- **Review with another agent**, on demand (`POST /api/sessions/:id/review`): a read-only reviewer session on another provider, started by a person.
- Nothing else checks a session's pull request before a person merges it, beyond the project's own CI.

So Assisted already has the pieces; what it lacks is anything that holds a session to them by default.

### 16.3 Gates outside the factory

| Gate point (§5.3) | In Assisted and Manual |
|---|---|
| `turn` gates | Run after each turn that changed the session's worktree, with the checks loop on by default where the project has gates. A person can still turn it off for one session; the session view then says its work is ungated |
| The round cap | The session stops with the failing gates' output and an inbox item. No loop counter, failure streak or pause: those belong to the factory loop |
| `pr` gates and diff rules | Run on the head of the session's pull request, recorded per head in a record of the pull request's own (`PrGateRecord`), so a session that takes the work over reads the same results. They run in the session's worktree between turns, while its Checks switch is on. A worktree that isn't at the head is never reset: the gates wait and the standing says its commits have to be pushed |
| A failing `pr` gate or a diff-rule finding | Sent back to the session once per head as a revise message, at most three heads in a row; then an inbox item instead. You can allow a finding, as only a person can in the factory |
| Merge checks | Shown on the pull request in CodeFactory. A person's merge in CodeFactory refuses while a gate is red or hasn't finished, unless you allow it with a reason; that allowance is recorded for the head. The factory's own merge is held to its own gates and is not asked twice |
| A gate red on the default branch | Never sent to a session, as in the factory: the checks loop asks the same guard (built in 2c). A project that isn't on GitHub is read from its own repository: the runner fetches `origin` when it has one, else the local default branch is the head. Its inbox item names the gates that were red and closes only when a reading covers every one of them and they all pass (a passing run re-reads the gates the item names; a gate that has left the project's checks no longer holds it open), in every mode. Not covered: a project that isn't a git repository, one whose sessions run in Docker, and a session on another runner; there every failure is the session's own, and a "Checks still failing" item says the default branch couldn't be checked |

A person can still merge on GitHub while gates are red. Publishing the gates as a GitHub status check, so branch protection can require them, is an open point (§14).

### 16.4 The session flow

A session carries a piece of work when it has a `workKey` for an issue or pull request, or opens a pull request. Its flow:

```
Session:   [Clarify] ─► [Plan] ─► Implement ─► Gates ─► Review ─► [Accept] ─► Merge (you)
```

| Step | In Assisted | Differs from the factory |
|---|---|---|
| Clarify | Only when the session starts from an issue; the questions go to you in the session, with an inbox item | No wait-then-assume: you are there to answer |
| Plan, parts | When the work is too large for one go, as §8 | The plan always waits for your approval |
| Implement | The session itself, held to `turn` gates | Started by you, the PM or an automation, not the loop |
| Gates | `pr` gates and diff rules on the head | None |
| Review | An independent reviewer, on another provider when one is available, started by CodeFactory when the session opens a pull request | Today's on-demand review becomes the default |
| Accept | When the work has criteria (from Clarify or the issue) | None |
| Merge | You, always | Never automatic |

Bugs and docs changes in Assisted skip Clarify and Plan, as in the factory.

**Spec first** (added 2026-12-02). A session a person starts can be Spec first (`StartSessionRequest.specFirst`, `Session.spec`, `session-spec.ts`): the agent hands in a spec and acceptance criteria with `submit_spec` before it changes code, the person edits and approves them in the session (`POST /api/sessions/:id/spec`, a decision on the version shown), and the agent builds to the approved version. `create_pull_request` is refused until then, and the default review reads the approved spec. It is the factory's Analyze-and-approve, for a person's own session. Any agent session a person started may also hand one in unasked (`mayHandInSpec`), so a spec it wants approved reaches the person as the card rather than as a chat message; the session then waits on the approval like a Spec first one.

### 16.5 The rail in the session view

`gateTrail` takes a mode-neutral input (§4.2), built either from a factory item or from a session's work: its `workKey`, its pull request, its checks results and its reviewer session. The gate rail is one component, shown in every mode:

- **Factory modes:** the Factory view's side sheet and the item page, for factory items.
- **Assisted and Manual:** the session view (the thread header, and the session's pull request in the GitHub panel), for any session that carries work (§16.4). It looks the same as a factory item's rail, so a person reads one picture whatever the mode.
- **Ungated work is visible, never blank.** In a Manual project without gates, or a session whose checks loop was turned off, the rail still shows, with those gates marked Off (§4.3). The rail never suggests that work was checked when it wasn't.

**As built in phase 2c-v** (2026-11-30). The session flow is `SESSION_FLOW` (Implement, Gates, Review, Merge; no Intake, since nothing identifies a type), its worker is a new `agent` role (the session itself), and `GatesStanding` gains `off`. The trail input gained `gatesEarly` (the Gates step shows a standing before the work reaches it: a session's turn gates have a result before there is a pull request, and Off is Off from the start), `gatesDetail` (the gates' own words, such as "its commits have to be pushed") and `reviewSkipped` (the Review step reads Skipped where the default review is off and none was asked for). `lib/session-rail.ts` builds the input from the session, its pull request's gates (`GET /api/prs/:id/gates`, refreshed on `pr_gates.updated`), the review that holds it and its project; a server from before the gates answers 404 and the rail reads the session alone. It is drawn under the thread header and at the top of the GitHub panel, for an agent session that can change code; the Assistant, Chief and Read-only sessions have none.

**Clarify on the session rail** (built 2026-12-01). `SESSION_FLOW` starts with Clarify (worker `agent`, gate "No question to you is open"), shown only for a session Clarify applies to: one that starts from an issue in an Assisted or Manual GitHub project (`clarifyApplies`, which the system prompt's Clarify rule reads too). `gateTrail` leaves the step out of a session trail whose input has no `clarify`, so every other session's rail reads as before; showing a permanent Skipped there would add a step that never applied (§16.6: a request typed in chat is already a conversation). Whether the issue is a feature, a bug or mechanical is the agent's call and nothing records it, so the step reads only recorded state, never the model's prose: the session's detail (`GET /api/sessions/:id`) carries `clarify` (`SessionClarify`), read from the session's items: its first question card that isn't an MCP form, who answered it, and whether a completed file edit came before or after it. `sessionClarifyStanding` turns that and the pull request into the step's standing:

| Recorded | Clarify reads | The session is at |
|---|---|---|
| No question and no file edit yet | Working, "No question asked yet" | Clarify |
| The first question came before any edit and is open | Waiting on you | Clarify |
| It was answered | Passed ("You answered", "The project manager answered") | Implement onwards |
| It is still open but an edit came after it, or there is a pull request | Passed on an assumption | Implement onwards |
| It was declined, cancelled or failed | Skipped, "The question was withdrawn" | Implement onwards |
| An edit came first, or there is a pull request and no question | Skipped, "Built without a question" | Implement onwards |

`ClarifyStanding` gained `working` for the first row. A change made only by a shell command isn't a file edit; the pull request still closes Clarify then. The web app reads the record only where Clarify applies, again on the session's updates and checkpoints, and the Clarify mark opens what was recorded.

The session view gains the rail in phase 2, together with the session flow, so it shows real gates from its first day. Phase 1 builds the input and the component so that nothing in them assumes a factory item, and renders the rail for factory items only.

**The headline, the compact bar and the step cards** (built 2026-12-01, presentation only). The rail reads what is already recorded and acts through controls that already exist:

- **A headline with the next action.** One line above the rail says where the work stands, with at most one button. `railHeadline` (`apps/web/src/lib/rail-headline.ts`, pure and tested) reads the trail, the open question cards in the inbox, the gates failing on the head, the reviewer's session (the one running, else `PrGateRecord.review`) and the pull request. The first case that applies wins: merged or closed; "Waiting on you: <the question>" or "N questions" with **Answer** (opens the session at the question card, `?item=`); "Gates failing: Tests" with **Show failures** (the gates' detail); "Stopped at Review: the reviewer was stopped" with **Retry review** (the review dialog), or the reviewer's own `finish` summary when it asked for changes; "Stopped at <step>"; at Merge "Ready to merge" with **Merge** (the gated merge, so Merge anyway applies), or what stands in the way (conflicts, CI failing or running, a draft); "Checks are off for this session" with **Turn on** (`updateSession`, only when the session has checks); else the current step in words.
- **The compact bar.** Under a session's header the full row gives way to one line about 36px tall: the headline, a thin bar with one segment per step in its node's colour (each a button whose tooltip and label give the step, its state and its note), and the action. The full stepper is in the GitHub panel's "Gates and review", shown for a session with an issue or a pull request. A factory item's page keeps the row stepper and gains the headline above it; its only action is Show failures.
- **Step cards in the panel.** Under each step a small card holds what is recorded behind it: the gates as chips (name, ✓/✗/–, duration; each opens that gate's command and the end of its output), the review (the reviewer's provider and model, how long it took, its outcome and summary, the latest review on GitHub), what merging needs (CI, gates, review, conflicts; ticked, missing or not known yet), the open question with **Answer** and how long it has waited, and the pull request's commits, files and lines.
- **Finished steps fold away.** Passed and skipped steps before the current one fold to one line each ("Gates 3/3 · took 1m 6s"); a click opens one, **Show all** opens them all. The current, a failed step and an assumption never fold.
- **Motion.** The line between nodes fills as the work reaches the next step, a node whose state just changed rings for a moment, and running states pulse; all of it only where the system allows motion.
- **Not recorded, so not shown.** How long Clarify, Implement and Merge took (nothing records when a step starts or ends; only gate runs, review sessions, question cards and turns carry times), how many tests failed inside a gate (only its exit and output tail), and a review's findings as a count (the reviewer's verdict is in its final message; only its `finish` outcome and summary are recorded). The trail doesn't read a finished review (`PrGateRecord.review`): once the default review ends, the Review node stays at Working while the headline and card say how it ended.

### 16.6 Decisions for Assisted and Manual

Confirmed by the project's owner on 2026-11-29.

| Topic | Decision |
|---|---|
| Manual mode | Gates available, off by default; a project turns them on |
| Default in Assisted | Gates on for every project that has them |
| Independent review in Assisted | On by default for a session that opens a pull request |
| Clarify in Assisted | Only for a session that starts from an issue; a request typed in chat is already a conversation with you |
| A merge in CodeFactory while gates are red or haven't finished | Refused unless you allow it with a reason ("Merge anyway"): a red gate or an unallowed finding says so, and gates that are waiting or running say "Gates haven't finished". The allowance is recorded for that head only, and one given while gates were unfinished doesn't cover a head that then fails. It applies to a person's merge (the pull request panel and the inbox); the factory's merge opts out because it holds a pull request to its own gates |
| Models in Assisted and Manual | The session you start keeps your model for everything it does, **gate-fix rounds and the round cap included: no tier, no escalation** (§15.4 rule 3, narrowed 2026-11-30). A project can set tiers (`Project.tiers`, per project, each unset by default, with a switch); they reach only the default review, which runs as a session of its own on the project's `strong` tier when set, else as today |
| The gate rail | Shown in every mode, Manual included, in the same form as the factory's; gates that are turned off show as Off, not as missing |

### 16.7 One worktree per piece of work

Added 2026-11-29, at the owner's request. The repositories CodeFactory builds can be multi-gigabyte monorepos, so every extra worktree costs real disk and real minutes of setup.

**The rule.** A piece of work has one worktree. Every agent on that work uses it: the analyst, the builder, its gate-fix rounds, the reviewer, an integrator, and every part of a planned feature. Separate pieces of work run in parallel, each in its own. The one exception is the default-branch guard's worktree (§5.3): one per project, holding no work.

**What exists today.** A factory reviewer already works in the builder's worktree while it is there, and gets a fresh one on the pull request's head in four cases: a revert opened through the API, an author whose session is gone, a worktree that cleanup removed, and an earlier reviewer whose environment couldn't verify the change. An integrator gets a fresh worktree on the pull request's branch. "Review with another agent" makes a new branch and worktree with the source's checkpoint restored.

**In the factory** (phase 2b):

| Case | Today | Under the rule |
|---|---|---|
| The builder's worktree is gone when the reviewer or `pr` gates need it | A fresh worktree on the pull request's head | It is restored, as the audit restores it today |
| A revert opened through the API (no builder ever existed) | A worktree for its reviewer | One worktree for the item, created on first need; every later agent shares it |
| An integrator, when the author's session is gone | A fresh worktree on the pull request's branch | It takes over the work's worktree; one is created only when none is on disk |
| A reviewer's environment couldn't verify the change, twice | The next reviewer gets a clean worktree | The work's worktree is reset (below). If a reviewer's environment still can't verify after that, the item stops for a person |

**The reset.** A checkpoint is taken first, so nothing is lost. Tracked files are then reset to the pull request's head and untracked files are removed. Ignored files are kept: dependencies and build caches are never wiped.

**As built in phase 2b** (2026-11-30). The table above holds, with these details settled while building:

- **Who holds the worktree.** When it is not the item's current builder, the item records the session that does (`FactoryItem.worktree`: the session and since when). That is the session that created it when the work had none, or a pull request agent that was let go while its worktree was still on disk. The folder is always read from that session. Cleanup keeps that session until the item is finished, then archives it last.
- **A worktree still being created.** A session starts in the background, so its folder is known a little after it is recorded. Until then (at most ten minutes, and not once the session failed) a reviewer or integrator that needs the worktree waits rather than make a second one. After that the item stops for a person; no fresh worktree is made.
- **An integrator taking over.** A reviewer mid-turn in the worktree is stopped and let go: its review was of a head about to change. A gate run on the head being replaced is cancelled; a gate run on another head, or another agent's turn, is waited for. The folder is then fetched and, only when it is not on the pull request's branch at its head or has uncommitted changes, checkpointed and reset. No reviewer starts while the integrator's turn runs; the review starts after, on the head it leaves.
- **A restored worktree.** The agent that brings a removed worktree back does so in a turn of its own, and the review starts once that turn is over.
- **A re-review of stopped work.** Its reviewer reads the change offline in the work's worktree, so the worktree is first brought to the pull request's head, in the same way as for an integrator.
- **A head pushed from outside the worktree** (a person's push, a suggestion accepted on GitHub) gets its `pr` gates: while nobody is mid-turn in the worktree it is brought to that head, once per head, and the gates run there.
- **What a reset moved aside.** A reset never runs while the builder is mid-turn, and the runner refuses it under any turn in the worktree. The item records the checkpoint the files went to, and the work's agent is told in its next brief, with the commands to look at it and take a file back.
- **Commits in the worktree that the pull request doesn't have.** A checkpoint keeps files, not commits, and git's reflog is not a place to keep work. Before any reset the runner compares the worktree's commit with the pull request's head:
  - **Behind** it: the reset is a fast-forward.
  - **Ahead** of it (commits that were never pushed): nothing is reset. The work's agent is asked to push, once per head, and what needed the reset waits for the head that push makes. If the agent ends its turn without pushing, or the work has no agent to ask, the item stops for a person. The commits are still on its branch.
  - **Diverged**: the worktree's commit is kept as `refs/codefactory/set-aside/<item>/<n>` before the reset. The item records the ref beside the checkpoint, and the agent's next brief names both.
  - **A runner from before this is sent no reset.** A runner says in its `welcome` that its reset drops no commit (`RunnerCapabilities.resetKeepsCommits`). One that doesn't say would ignore the request and reset whatever is there, so the server checks first: nothing is sent, nothing is reset, and the item stops for a person, who restarts the runner. As a second guard, an answer that doesn't say which of the three it found also stops the item.
- **A reset that is refused or fails** stops the item for a person, in every case above. No fresh worktree is made instead.

**In Assisted and Manual** (phase 2c). The default review of a session's pull request, and "Review with another agent", run read-only in the session's own worktree, with no new branch.

- **Pinned.** The review covers one commit: the session's latest settled checkpoint, which already holds its uncommitted files.
- **The session waits.** While its review runs, the session takes no turn. A message sent to it is queued; the session view says "Review running: your message is queued" and offers **Cancel review**, which sends the message at once.
- **Stale.** If the head moves during the review, the review is marked stale and runs again on the new head.

