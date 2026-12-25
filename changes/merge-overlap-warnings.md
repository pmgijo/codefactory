---
section: added
---

- **Overlap warnings and faster PR reads.** When a pull request merges, any other session in the project that's in the middle of a turn and has edited one of the merged files is told in that turn, with the files, so it can check for conflicts before it pushes. Sessions between turns aren't sent anything. The factory also reads its pull requests from GitHub a few at a time instead of one by one. Turn both off with **Faster merges and overlap warnings** in Settings > Agent sessions.
