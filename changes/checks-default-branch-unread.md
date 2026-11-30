---
section: changed
---

- **Checks that fail on the default branch too are told apart in projects that aren't on GitHub.** A session's failing check is now read against the project's own default branch (the runner fetches `origin` when it has one), so it isn't sent back to the session when it fails there as well. The inbox item for a gate that fails on the default branch now closes by itself once a later reading on a newer head is green, also outside the factory modes. Where the default branch can't be checked (a project that isn't a git repository, one whose sessions run in Docker, or a session on another runner), the "Checks still failing" item says so and suggests running the check there before sending the session back to fix it.
