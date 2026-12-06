---
name: Fix Snyk issues
description: Each weekday, reads the open high and critical issues Snyk reports for the repository and starts a session that fixes the next batch, sized for one pull request. Later runs take the batches that follow.
trigger:
  type: cron
  expression: "0 6 * * 1-5"
action: fix_security_issues
workKey: automation:fix-snyk-issues
autonomy: auto
requiresGithub: true
security:
  sources: [snyk]
  minSeverity: high
  maxFindings: 8
guards:
  overlapPolicy: skip-if-running
  maxPerDay: 1
  catchUpMissed: true
---
Keep the pull request to this batch. Upgrade each vulnerable package once, to the lowest version that fixes all of its issues. If a fix needs a major upgrade or a large change, leave it out and open a GitHub issue that explains what is needed.
