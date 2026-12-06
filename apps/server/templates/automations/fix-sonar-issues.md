---
name: Fix SonarQube issues
description: Each weekday, reads the open blocker and critical issues SonarQube reports on the main branch and starts a session that fixes the next batch, sized for one pull request. Later runs take the batches that follow.
trigger:
  type: cron
  expression: "40 6 * * 1-5"
action: fix_security_issues
workKey: automation:fix-sonar-issues
autonomy: auto
requiresGithub: true
security:
  sources: [sonar]
  minSeverity: high
  maxFindings: 10
guards:
  overlapPolicy: skip-if-running
  maxPerDay: 1
  catchUpMissed: true
---
Keep the pull request to this batch, and fix each issue the way Sonar's rule describes without changing behaviour. If a fix needs a large refactoring, leave it out and open a GitHub issue that explains what is needed.
