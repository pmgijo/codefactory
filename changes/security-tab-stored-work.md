---
section: changed
---

- **The Security tab no longer reads Snyk, Wiz and SonarQube every time you open it.** It shows the last report CodeFactory read, kept across restarts, with when it was read. **Refresh** reads the tools again, and the Automated Workflow does when the report is older than 30 minutes and it needs new work.
- **The Security tab shows which issues agents are working on.** Each issue a batch or a fix session has, or had, carries a badge that links to the work: being fixed, in a fix session, fixed and waiting for the next scan, failed, left on purpose (with the reason), rejected, or needs you. Issues already being fixed can't be ticked for another fix, and the fix automations leave out issues the Automated Workflow or a fix session has, or has already tried.
