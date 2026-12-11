---
section: added
---

- **Sessions archive themselves when their pull request merges.** Once a session's pull request is merged, CodeFactory archives the session, after any turn it is in or question it waits on. Archiving works as the Archive button does: uncommitted changes keep the worktree, and the branch, checkpoints and transcript stay. Sessions whose pull request merged before this are archived too, within a minute of starting CodeFactory and hourly after that. Unarchive a session to carry on in it; it isn't archived again for the same pull request. Factory work keeps its own cleanup. Turn it off in Settings → General → Agent sessions ("Archive when the pull request merges").
