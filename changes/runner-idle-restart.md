---
section: added
---

- **The runner restarts itself when idle after a long uptime.** Once it has been up 6 hours, the next time no session is working or queued and no terminal is open, CodeFactory restarts it the same way as Settings' Restart runner, so a runner left running all day doesn't slow down. Sessions carry on with your next message. Turn it off in Settings → Runner → Restart when idle. The runner's log also records its memory and the number of Claude and Copilot processes once an hour.
