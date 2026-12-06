---
section: fixed
---

- **A dark factory's scout no longer reopens a broken session every two seconds.** When the scout's session couldn't be reopened for a new round (its provider refused to open it), the factory tried again on the very next step, which that failed attempt itself triggered, so the session flipped between running and stopped around the clock, filling the database with session updates and revoked MCP tokens. Now the factory archives that session, waits the usual time between rounds and then starts the scout on a fresh session. The scout's card on the factory view says why the round didn't run.
