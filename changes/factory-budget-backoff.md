---
section: fixed
---

- When Claude's model gateway budget runs out (no reset time), factory work moves to GitHub Copilot at once and stays there. Claude is tried again after 30 minutes, then after longer waits each time it is still out (up to 8 hours), and Retry no longer sends the work straight back to it.
- The Assistant no longer stops a factory item that CodeFactory has just moved to another provider because of the earlier provider's error.
- A factory item whose agent exited now shows the last thing the agent printed (for example a proxy or certificate error) as the reason.
