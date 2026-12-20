---
section: fixed
---

- When Claude's model gateway budget runs out, CodeFactory keeps work on GitHub Copilot until the budget is back, also after a restart. Before, a restart, or a check that couldn't see the budget, sent new work back to Claude about every half hour, and each failed try opened another Copilot session. Agent sessions and the factory now share one saved pause.
