---
section: added
---

- **Fix Snyk, Wiz and SonarQube issues on a schedule.** Three new automation templates, one per source, each read the open issues and start a session that fixes one batch sized for a single pull request, most severe first, keeping a package's or a file's issues together. Later runs take the next batch: a batch stays claimed for 14 days while its pull request waits to be merged and scanned. SonarQube's open issues on the main branch now show in the project's **Security** tab next to Snyk's and Wiz's.
