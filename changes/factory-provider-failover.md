---
section: changed
---

- With **Switch provider automatically when a limit is hit** on, factory work whose agent's provider stops working (a rejected gateway key, a sign-in, a usage limit or budget) moves to the other provider instead of waiting for it, and a rejected gateway key is read again once first. Projects whose sessions run in Docker still wait.
- A factory item that stopped now says why on the step it stopped at, such as the provider's error, instead of only "Stopped here".
- Settings › Model gateway now says that Claude Code agent sessions use the gateway ahead of `~/.claude/settings.json`.
