---
section: added
---

- **Your sessions' pull requests are reviewed by another agent, by themselves.** In an Assisted project, when a session you start opens a pull request, CodeFactory has another agent review it read-only, in the session's own folder. It runs after the project's pull request gates have passed (or at once when the session's **Checks** are off); a failure goes back to the session and the review waits for the head that passes. The session waits while the review runs: the session view says **Review running: your message is queued** and offers **Cancel review**. A review's cost shows beside the session's own as **+ review ≈ $0.40**. Switch it off per project under **Settings > General > Reviews of pull requests**; Manual projects start with it off.
