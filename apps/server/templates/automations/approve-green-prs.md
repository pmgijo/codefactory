---
name: Approve green PRs
description: When every check on a CodeFactory pull request passes, reads the change and approves it as this machine's GitHub account if it looks fine, or leaves one comment if not. Never merges and never fixes anything.
trigger:
  type: event
  event: pr.checks_passed
action: start_session
workKey: automation:approve-pr:{{pr.number}}
title: "Approve PR #{{pr.number}}"
autonomy: auto
requiresGithub: true
guards:
  overlapPolicy: queue
  maxConcurrent: 3
---
Every check on pull request #{{pr.number}} ({{pr.url}}) in {{project.name}} just passed. Give it a quick, generic review and approve it if it looks fine. You review and approve only: the machine that opened the pull request does any fixing.

## Never
- Never merge, enable auto-merge, close, or request changes (`gh pr merge` and `gh pr review --request-changes` are off limits).
- Never fix anything: no checkout, edits, commits or pushes, no re-running checks, no follow-up session or issue.

## 1. Is this one to review?
Stop with `finish` and say why when any of these is true:
- The branch `{{pr.branch}}` doesn't start with `codefactory/` (only CodeFactory's pull requests are approved here).
- The pull request is a draft, closed or merged (`gh pr view {{pr.number}} --json isDraft,state,author,headRefOid,reviews`).
- Its author is this machine's own account (`gh api user --jq .login`): GitHub doesn't allow approving your own pull request.
- This account already approved the current head commit.

## 2. Are all checks green?
Run `gh pr checks {{pr.number}}`. Every check must have passed (skipped or neutral is fine). If any check is pending or failing, or there are none, stop with `finish` and leave the pull request alone.

## 3. Review
Read `gh pr view {{pr.number}}` and `gh pr diff {{pr.number}}`. Check that:
- The change does what the title and description say, and nothing unrelated.
- No test was deleted, skipped or weakened to make checks pass, and no check or CI config was switched off.
- No secrets, tokens or credentials were added.
- Nothing is plainly broken (a removed export still used, an error swallowed, a guard taken out).

## 4. Act
- **Looks fine:** `gh pr review {{pr.number}} --approve --body "<one or two lines on what you checked>"`.
- **Concerns:** `gh pr review {{pr.number}} --comment --body "<each concern, with the file and line>"`, once. Don't approve.

Call `finish` with the pull request link, approved or commented, and why.
