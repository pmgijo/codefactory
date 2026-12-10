---
section: added
---

- **Agents can read Sonar, Snyk and Wiz findings themselves.** `get_sonar_report` returns a pull request's Sonar quality gate, issues and hotspots on demand. `get_snyk_pr_report` returns what Snyk's pull request checks reported on GitHub: check results, file:line annotations and Snyk code scanning alerts. `list_security_issues` lists the open Snyk, SonarQube and Wiz issues from the Security tab, filtered by source, severity, files or a pull request's changed files. CodeFactory reads them with its own credentials, which never reach the agent.
