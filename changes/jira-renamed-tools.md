---
section: fixed
---

- **Agents can move and comment on Jira tasks again.** Atlassian renamed its comment tool and moved the list of a task's moves out of the tools it shows, so `jira_move_task` and `jira_comment` failed with "doesn't offer". The moves are now read with the task itself, and comments use the current tool, with the earlier names kept as a fallback.
- **A hand-off to the other provider keeps the request the failed turn never answered.** When Claude's turn failed at the gateway, its error text counted as a reply, so the new session didn't know what you had asked for.
