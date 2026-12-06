---
section: added
---

- **Chief passes on work it can't run instead of reporting "cancelled".** Chief is read-only, so a command it tried (`Get-PSDrive`, a build) was refused and came back as "operation cancelled by user". Now it hands such work on: to the project's Assistant, which starts an agent session, when it's about a project, and otherwise to a **helper agent** for work on the computer itself (disk space, a tool's setup). A helper works in a folder of its own at Supervised, so you approve each command and change, and Chief tells you its result. For disk space Chief first offers to clean up finished worktrees.
