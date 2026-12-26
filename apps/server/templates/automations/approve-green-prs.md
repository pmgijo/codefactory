---
name: Approve green PRs
description: When every check on a CodeFactory pull request passes, reads the change and approves it as this machine's GitHub account if it looks fine, or leaves one comment if not. Run now does the same for every open CodeFactory pull request that is already green. Never merges and never fixes anything.
trigger:
  type: event
  event: pr.checks_passed
action: start_session
workKey: automation:approve-pr:{{pr.number}}
title: "Approve green PRs {{pr.number}}"
autonomy: auto
requiresGithub: true
guards:
  overlapPolicy: queue
  maxConcurrent: 3
---
Review CodeFactory pull requests in {{project.name}} whose checks all pass, and approve each one that looks fine. You review and approve only: the machine that opened a pull request does any fixing.

Pull request for this run: "{{pr.number}}".
- **A number:** its checks just passed. Review only that pull request.
- **Empty** (someone pressed Run now): catch up. List open pull requests with `gh pr list --state open --json number,headRefName,isDraft --limit 100`, keep those whose branch starts with `codefactory/`, and review each one in turn, oldest first. Call `report_progress` with how many you found.

## Never
- Work only on this project's repository, the one your worktree is a clone of: never pass `--repo` to `gh` and never act on another repository.
- Never merge, enable auto-merge, close, or request changes (`gh pr merge` and `gh pr review --request-changes` are off limits).
- Never fix anything: no checkout, edits, commits or pushes, no re-running checks, no follow-up session or issue.
- Never write a file outside your worktree, not even to the temp folder. Pass short text inline (`--body "..."`). If you need a file, such as a review body for `--body-file`, put it in your worktree under `.codefactory-tmp/`, never commit it, and delete it when you're done.

For each pull request `<n>`:

## 1. Is this one to review?
Skip it, noting why, when any of these is true:
- Its branch doesn't start with `codefactory/` (only CodeFactory's pull requests are approved here).
- It is a draft, closed or merged (`gh pr view <n> --json isDraft,state,author,headRefName,headRefOid,reviews`).
- Its author is this machine's own account (`gh api user --jq .login`): GitHub doesn't allow approving your own pull request.
- This account already approved or commented on its current head commit.

## 2. Are all checks green?
Run `gh pr checks <n>`. Every check must have passed (skipped or neutral is fine). If any check is pending or failing, or there are none, skip it and leave it alone.

## 3. Review
Read `gh pr view <n>` and `gh pr diff <n>`. Check that:
- The change does what the title and description say, and nothing unrelated.
- No test was deleted, skipped or weakened to make checks pass, and no check or CI config was switched off.
- No secrets, tokens or credentials were added.
- Nothing is plainly broken (a removed export still used, an error swallowed, a guard taken out).

## 4. Act
- **Looks fine:** `gh pr review <n> --approve --body "<one or two lines on what you checked>"`.
- **Concerns:** `gh pr review <n> --comment --body "<each concern, with the file and line>"`, once. Don't approve.

Call `finish` with a table: pull request link, approved, commented or skipped, and why.
