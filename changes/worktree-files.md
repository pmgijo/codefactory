---
section: added
---

- **Files to copy into new worktrees.** A new worktree now gets the project's local, git-ignored files it needs to run, such as each app's `.env.local` in a monorepo and the one at the root. CodeFactory copies them from your project folder when it creates the worktree, before setup. Choose the patterns per project in Settings → General; the default is `.env`, `.env.local` and `.env.*.local`. Only files git ignores are copied, never one the worktree already has.
