---
section: added
---

- **Pull request gates for your own sessions.** In a project with `"stage": "pr"` checks, a session's pull request now gets them too, as a factory item's does: once per pushed head, in the session's worktree, between its turns. The diff rules read the pull request's own lines for a new suppression, a test switched off, a changed gate config or a placeholder. What fails goes back to the session once per head, up to three heads in a row; after that your inbox says so under **Checks still failing**. Only you can allow a finding. This runs while the session's **Checks** switch is on, and never moves the session's worktree: with commits that aren't pushed yet, the gates wait for the push. The results aren't shown in the session view yet.
