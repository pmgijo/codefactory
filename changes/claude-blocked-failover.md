---
section: fixed
---

- **Work moves to GitHub Copilot when your organization's settings block Claude Code.** A Claude Code whose managed settings refuse how CodeFactory starts it (`disableSideloadFlags`) used to fail every turn and retry three times. The turn now fails once with a clear reason, and the work goes to Copilot, as it does when Claude is out of budget.
