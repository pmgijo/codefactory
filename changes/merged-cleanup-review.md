---
section: fixed
---

- **Cleaning up a merged session's worktree works after a review.** A finished review by another agent stayed open in the session's folder and kept its worktree, so Remove worktree always failed and offered Undo. Archiving a session now archives its own finished reviews with it. A review that's still working still keeps the worktree.
