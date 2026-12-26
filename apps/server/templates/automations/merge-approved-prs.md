---
name: Merge approved PRs
description: Runs only when you press Run. Merges every open CodeFactory pull request that this machine's GitHub account approved on its current commit and whose checks all pass. Skips anything else and says why. Never fixes, pushes or overrides branch protection.
trigger:
  type: manual
action: start_session
workKey: automation:merge-approved-prs
title: Merge approved PRs
autonomy: auto
requiresGithub: true
guards:
  overlapPolicy: skip-if-running
---
Someone pressed Run: merge the CodeFactory pull requests in {{project.name}} that are approved and green. You merge only: you never change a pull request.

## Never
- Work only on this project's repository, the one your worktree is a clone of: never pass `--repo` to `gh` and never act on another repository.
- Never fix anything: no checkout, edits, commits or pushes, no re-running checks, no follow-up session or issue.
- Never approve, request changes or comment to get a pull request through.
- Never override the repository's rules: no `--admin`, no `--auto`, no bypassing branch protection or a merge queue.
- Never write a file outside your worktree, not even to the temp folder. Pass short text inline (`--body "..."`). If you need a file, such as a review body for `--body-file`, put it in your worktree under `.codefactory-tmp/`, never commit it, and delete it when you're done.

## 1. Find candidates
- Your account: `gh api user --jq .login`.
- List open pull requests: `gh pr list --state open --json number,headRefName,isDraft --limit 100`. Keep those whose branch starts with `codefactory/`, oldest first. Call `report_progress` with how many you found.

## 2. Check each pull request `<n>`
Read `gh pr view <n> --json isDraft,state,headRefOid,mergeable,mergeStateStatus,reviews,reviewDecision`. Skip it, noting why, unless all of these hold:
- Not a draft, and still open.
- Your account has an `APPROVED` review on the current head commit (its `commit.oid` equals `headRefOid`) and nobody's latest review requests changes.
- `gh pr checks <n>` shows every check passed (skipped or neutral is fine), with at least one check.
- `mergeable` is `MERGEABLE` (no conflicts) and GitHub doesn't report it as blocked.

## 3. Merge
- Pick the method once: `gh repo view --json squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed`, and use squash if allowed, else merge, else rebase.
- `gh pr merge <n> --squash` (or `--merge` / `--rebase`). If GitHub refuses, note its reason and move on; don't retry another way.

Call `finish` with a table: pull request link, merged or skipped, and why.
