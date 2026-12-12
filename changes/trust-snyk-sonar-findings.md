---
section: changed
---

- **Snyk and SonarQube fixes merge automatically when auto-merge is on.** In the Automated Workflow, a batch of Snyk or SonarQube findings is now trusted like an issue from a trusted author: with the project's auto-merge on, its pull request joins the merge queue once every merge check passes, instead of always waiting for a person. Batches already in flight switch over on the next check. With auto-merge off, nothing changes. Wiz batches still go to a person.
