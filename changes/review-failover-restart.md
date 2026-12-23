---
section: fixed
---

- **A review that fails on Claude's budget starts again on GitHub Copilot.** With "Switch provider automatically when a limit is hit" on, a review whose provider hit its limit, rejected its key or kept failing used to stop with "couldn't move to GitHub Copilot", because a review has no branch to hand off. CodeFactory now starts the same review on the other provider.
