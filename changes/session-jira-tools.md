---
section: added
---

- **Agent sessions can read, comment on and move Jira tasks.** In a project linked to Jira, agents get `jira_read_task`, `jira_comment` and `jira_move_task`, which use the project's existing Jira sign-in, so they work on Claude Code and GitHub Copilot alike without a connector of their own. They only touch tasks of the linked Jira project, the writes aren't offered to read-only sessions, and each call shows in the session. Unlinking Jira or signing out takes the tools away. A move names the status to go to and Jira finds the way there; when Atlassian doesn't offer a tool to the sign-in, the error lists the tools it does offer.
