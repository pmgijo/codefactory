---
section: fixed
---

- When failover moves a session to GitHub Copilot, the new session now gets the message the Claude session never answered, word for word, and does it first, instead of taking the earlier work for finished.
- The hand-off notice links to the new session, and the stopped session says where its work continues. A message typed in the stopped session goes to the new one, instead of trying Claude again or starting another hand-off.
- The new session can show files from the session it continues, such as a mock that session made.
