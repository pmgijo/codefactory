---
section: changed
---

- **New sessions in an Assisted project keep going until checks pass.** In a project with `checks` in `.codefactory/project.json`, a new session that you, the Assistant or an automation starts now has **Keep going until checks pass** on from the start. Before, it was on only when you switched it on. Switch it off for a session under **Checks** in the New session view or the session's composer. Manual projects are unchanged (off until you switch it on), Read-only sessions never have it, and sessions that already exist keep their setting.
- **A session that stops with checks still failing tells you.** When the rounds run out, or a round changes nothing, your inbox gets an item under **Checks still failing** with each failing check and the end of its output. It closes by itself once the session's checks run again.
- **A check that already fails on the default branch isn't your session's to fix.** When a session's check fails, CodeFactory checks it on the default branch too, as it does for factory builders. One that fails there is left out of what the agent is sent and uses none of its rounds; the check card says so, and one inbox item under **Gates on the default branch** names it. This covers GitHub projects whose sessions run on this computer; elsewhere every failure goes to the session as before.
