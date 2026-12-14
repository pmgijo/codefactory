---
section: fixed
---

- **A GitHub repository the token can't see is no longer retried every minute.** Sync now says "the repository was not found, or the token has no access to it", waits 15 minutes between tries (sessions and pull requests finishing don't bring the next try forward; "Check again" does) and logs the reason once.
