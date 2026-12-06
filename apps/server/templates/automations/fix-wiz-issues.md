---
name: Fix Wiz issues
description: Each weekday, reads the open high and critical Wiz Code findings on the repository's default branch and starts a session that fixes the next batch, sized for one pull request. Later runs take the batches that follow.
trigger:
  type: cron
  expression: "20 6 * * 1-5"
action: fix_security_issues
workKey: automation:fix-wiz-issues
autonomy: auto
requiresGithub: true
security:
  sources: [wiz]
  minSeverity: high
  maxFindings: 8
guards:
  overlapPolicy: skip-if-running
  maxPerDay: 1
  catchUpMissed: true
---
Keep the pull request to this batch. Upgrade each vulnerable library once, to the lowest version that fixes all of its findings. If a fix needs a major upgrade or a large change, leave it out and open a GitHub issue that explains what is needed.
