---
section: fixed
---

- **A new project takes its default branch from the remote.** Adding a project read the default branch from the clone's `origin/HEAD`, which is set once at clone time and can name a branch the remote has since renamed or deleted, so new worktrees could start from the wrong branch. Adding a project now asks the remote, and falls back to `origin/HEAD` only while it still points at an existing branch.
