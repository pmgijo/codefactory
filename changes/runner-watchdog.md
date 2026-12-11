---
section: fixed
---

- **A runner that stops answering is replaced.** A runner could stop answering while its connection stayed open: every command then timed out, sessions stayed running and nothing recovered until a restart. The server now pings the runner every 15 seconds. One that sends nothing back for 90 seconds is dropped and reconnected, which leaves its agents running. It is replaced only if it still doesn't answer its health check two minutes later, so a runner that was just busy for a while keeps its sessions and their turns. One whose commands keep timing out for 5 minutes is restarted. A runner asked to shut down exits after a minute even if something inside it still hangs.
