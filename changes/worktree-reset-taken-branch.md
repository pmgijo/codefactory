---
section: fixed
---

- **Resetting a work's worktree never takes a branch another worktree has checked out.** With git older than 2.44, asking for the branch the project's own checkout is on moved that branch anyway; it is now refused before anything is touched.
