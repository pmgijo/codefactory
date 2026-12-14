---
section: fixed
---

- **Idle and stuck agent processes no longer pile up.** The runner now closes the agent process (Copilot, Cline, Claude Code) of a session that has had no turn for 30 minutes; its next message reopens it with the conversation intact. A turn that emits nothing for 30 minutes and isn't waiting on you is stopped, and its agent killed if it won't stop. Archiving a failed or finished session now also stops its agent. Both times and the kill grace are in `settings.json` under `providerProcesses` (`idleReapMinutes`, `stuckTurnMinutes`, `killGraceSeconds`; `0` turns a check off) and are read when a runner connects.
