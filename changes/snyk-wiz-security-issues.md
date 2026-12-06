---
section: added
---

- **Security issues from Snyk and Wiz.** Connect your company's Snyk organization and Wiz tenant in **Settings › Snyk & Wiz**, with a service token or service account kept in the OS keychain. Then link each project to its Snyk targets and its Wiz repository in the project's Settings. The new **Security** tab lists the open issues both tools report for the repository: vulnerable dependencies, code weaknesses, secrets and infrastructure as code, most severe first. Tick the issues to fix and an agent session fixes them in one pull request. The new **Fix security issues** automation does the same on a schedule. CodeFactory only reads from Snyk and Wiz, and agents never see the credentials.
