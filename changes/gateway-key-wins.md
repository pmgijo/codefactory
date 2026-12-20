---
section: fixed
---

- CodeFactory's model gateway key now reaches Claude Code sessions even when `~/.claude/settings.json` sets a gateway key or address of its own, which used to win. Your settings file isn't changed.
- A Portkey budget or limit error (HTTP 429 or 412) now counts as a usage limit instead of a passing error that was retried three times and then failed.
