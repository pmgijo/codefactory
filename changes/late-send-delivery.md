---
section: fixed
---

- **A message the runner confirms late is no longer sent twice.** When the runner answered a message after the server had stopped waiting, but the turn it started had already begun, the session showed as idle under a running turn and the message went back to the queue to be sent again. It now counts as delivered. A message from the factory, an Assistant or an automation that is already waiting word for word in the queue isn't queued a second time.
- **"Send now" no longer loses a message when the turn just ended.** A message sent into a running turn that finished at that moment failed with an error; it now goes as the next turn.
