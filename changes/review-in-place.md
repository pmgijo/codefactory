---
section: changed
---

- **A review runs in the session's own folder.** **Review with another agent** no longer makes a second worktree on a new branch: the reviewer works read-only in the reviewed session's worktree, which saves a full checkout in a large repository. While the review runs the session takes no turn; a message you send it is queued and goes out when the review ends. A session gets one review at a time.
