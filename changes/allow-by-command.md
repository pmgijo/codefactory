---
section: changed
---

- **"Always allow this session" covers the same command with any arguments.** Allowing `Join-Path $PWD "src"` also allows `Join-Path` with other paths, and `git status` covers `git status --short` but never `git push`. A command that runs several commands needs each of them allowed. A risky command (outside the worktree, a force push, credentials) is still remembered only exactly as you approved it.
