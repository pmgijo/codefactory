---
section: changed
---

- **A "Checks still failing" item says when the default branch couldn't be checked.** For a project that isn't on GitHub, runs in Docker or runs on another runner, CodeFactory can't tell whether a failing check also fails on the default branch. The item now says so, and suggests running the check there before sending the session back to fix it.
