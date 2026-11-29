---
section: changed
---

- **Factory builders run your project's turn gates.** In Automated Workflow and Dark factory projects that list `checks` in `.codefactory/project.json`, a builder's turn gates now run after each of its turns that changed code, and failures go back to it before a reviewer is asked (3 rounds by default). A builder whose gates still fail can't open its pull request, and one still failing after its rounds stops for **Retry** with the failing gates as the reason. Projects without `checks` are unaffected.
- **A gate that is already failing on the default branch isn't a builder's to fix.** When a gate fails in a builder's turn, CodeFactory checks it on the default branch too: from the CI check a gate names with `ciCheck`, otherwise in a worktree of its own, one per project, never your checkout. A gate that fails there is left out of what the builder is sent and fails no work; one inbox item names it.
- **A default branch that can't be checked doesn't burn tokens.** When that check can't run (the project's setup fails there, setup commands wait for your review, the runner is away, or the project runs in Docker sandboxes), the inbox says why. After two builds in a row stop on their gates this way, no new build starts until it works again or you dismiss that inbox item.
