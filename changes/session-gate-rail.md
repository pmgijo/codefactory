---
section: added
---

- **A session shows where its work stands: Implement, Gates, Review and Merge.** A strip under the session's header (and the top of the GitHub panel) draws the same gate rail the Factory view uses for its items. Gates says what the pull request's gates are doing and why, including "its commits have to be pushed" while the session's worktree is ahead of the pull request; its mark opens each gate and how it ended. Gates read **Off** when the session's Checks are off and **Skipped** when the project has none, so the rail never suggests work was checked when it wasn't. Review reads Skipped where the project's default review is off.
