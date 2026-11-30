---
section: changed
---

- **New sessions in an Assisted project keep going until checks pass.** In a project with `checks` in `.codefactory/project.json`, a new session that you, the Assistant or an automation starts now has **Keep going until checks pass** on from the start. Before, it was on only when you switched it on. Switch it off for a session under **Checks** in the New session view or the session's composer. Manual projects are unchanged (off until you switch it on), Read-only sessions never have it, and sessions that already exist keep their setting.
- **A session that stops with checks still failing tells you.** When the rounds run out, or a round changes nothing, your inbox gets an item under **Checks still failing** with each failing check and the end of its output. It closes by itself once the session's checks run again.
