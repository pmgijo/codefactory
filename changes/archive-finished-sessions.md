---
section: changed
---

- **Fewer sessions left behind.** A session is now archived when its pull request is closed without merging, not only when it merges, and an automation run's session that finishes without opening a pull request is archived when it completes. Both follow the existing archive-on-merge switch, and the normal archive still keeps a worktree with uncommitted changes.
