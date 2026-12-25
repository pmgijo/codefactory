---
section: fixed
---

- **A factory review that hits the Claude budget moves to GitHub Copilot.** When Claude Code reported the gateway's 412 or 429 only in its error text ("API Error: 412 Portkey Usage Limits Policy"), CodeFactory took it for an ordinary failure and started the next reviewer on Claude again. It now reads that as out of budget, so the next reviewer starts on Copilot.
- **Retry works on work retried before.** Retrying an item whose earlier attempt left a branch showed "Couldn't retry" with an invalid datetime, though the retry had gone through.
- **The item's reviewer shows the reviewer that's running.** After a reviewer failed, the item kept naming its provider until a fresh reviewer started.
