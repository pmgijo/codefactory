---
name: Fix security issues
description: Each weekday, reads the open high and critical issues Snyk and Wiz report for the repository and starts a session that fixes the most severe ones in one pull request.
trigger:
  type: cron
  expression: "0 6 * * 1-5"
action: fix_security_issues
workKey: automation:fix-security-issues
autonomy: auto
requiresGithub: true
security:
  minSeverity: high
  maxFindings: 10
guards:
  overlapPolicy: skip-if-running
  maxPerDay: 1
  catchUpMissed: true
---
Keep each pull request focused: if fixing an issue needs a major upgrade or a large change, leave it out of this one and open a GitHub issue that explains what is needed.
