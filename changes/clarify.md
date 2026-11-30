---
section: added
---

- **Features ask before they are built.** A feature's analysis now comes with an interview: a checklist of what the issue left unsaid and the agent's questions, each with a suggested answer and its source, which CodeFactory checks exists. In the Automated Workflow the questions go on the issue, and a blocking one holds the item at the new **Clarify** step, holding no agent or pull request room, until you answer on the new interview form or with a `1: B` reply on the issue from someone the project trusts. After **Wait before assuming** (`interviewWaitHours`, 24 hours) open questions become flagged assumptions. A dark factory answers from context at once and flags what it had to assume.
- **Assumptions in the pull request.** Answers nobody confirmed are listed in an **Assumptions** section CodeFactory writes into the pull request, on the issue, on the gate rail, in the reviewer's brief and the digest, and such a merge is always spot-checked. **Answer now** sends a late answer to the agent, or files a follow-up issue after the merge.
- **Mechanical features.** Mark a feature **Mechanical** before it starts, or label its issue `codefactory-mechanical`, and it is built without an interview; Clarify shows as skipped and gates, review and merge checks still run.
- **Clarify in Assisted sessions.** A session started from an issue in an Assisted or Manual project asks you about a feature in the session before building it.
