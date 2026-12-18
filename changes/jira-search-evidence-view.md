---
section: fixed
---

- **Jira tasks assigned to you are recognised again.** The Jira read asked Atlassian for its compact view, which names a task's assignee without their account id, so tasks assigned to the signed-in account never matched and the factory took none in. The read now asks for the `evidence` view, which includes the account id.
