---
section: fixed
---

- **Jira intake recognises your Atlassian account again.** Atlassian now wraps the signed-in account in a `data` object, which CodeFactory didn't read, so it never knew whose tasks were whose and took no Jira task in, silently. It reads the new answer, takes your name from a task assigned to you when the answer has none, logs once when it can't read the account, and Settings › Jira warns when it doesn't know which account is signed in.
