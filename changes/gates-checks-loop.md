---
section: changed
---

- **"Keep going until checks pass" no longer runs checks for nothing.** This applies to every session with the loop on, in every mode. After a turn that left the worktree exactly as the checks last passed on it, no checks run. After a fix round that changed nothing since the checks last failed, the rounds end there with a card that says so, instead of running the same checks again. Where there is nothing to compare with (a folder that isn't a git repository), the checks run after every turn as before.
- **Checks can be gates.** A check in `.codefactory/project.json` may set `name`, `kind` (`lint`, `types`, `tests`, `security`, `quality`, `other`), `stage` and `ciCheck`. Only `turn` gates run after a turn; a check that sets no `stage` is a `turn` gate, so existing projects behave as before. Each check gets `CODEFACTORY_BASE` (the branch the work started from) in its environment, so a command can look at changed files only.
