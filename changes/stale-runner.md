---
section: fixed
---

- **No more old runners left running.** A runner that was replaced but kept going (for example after a pull and restart) is stopped when the new runner starts, and a replaced runner now exits within a minute even if closing hangs. Only CodeFactory's own runner for the same home is ever stopped.
