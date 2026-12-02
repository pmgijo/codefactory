---
section: added
---

- **Free disk space from Home.** When free space where the worktrees live drops under 20 GB or 10% (Settings › General › Worktrees), Home proposes cleaning up finished worktrees: those whose pull request was merged or closed, or idle for the cleanup's days. Review lists them with their sizes, all ticked; uncommitted changes still keep a worktree, and the branches stay. Usage shows the free space and the same review.
- **Chief and the Assistants can clean up worktrees.** Ask them to free space and they list the finished worktrees with `clean_up_worktrees`, ask you which to remove, then remove those. An Assistant only touches its own project's.
