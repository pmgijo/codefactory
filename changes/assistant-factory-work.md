---
section: changed
---

- The Assistant no longer redoes a stopped factory item in a session of its own, whose work never reached the item: it runs the item again with Retry, and leaves provider errors to CodeFactory while failover is on.
- Retrying a factory item that has no pull request yet points the new builder to the earlier attempt's branch and worktree, so it reuses that work instead of starting over. The earlier branch and worktree are kept as they are.
