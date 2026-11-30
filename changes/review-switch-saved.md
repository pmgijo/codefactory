---
section: fixed
---

- **Turning off a project's review of pull requests now takes effect.** The switch under **Settings > General > Reviews of pull requests** was saved in the event log but not in the projects table the server reads, so a project you switched off was still reviewed by default (and one you switched on in Manual still wasn't). It is saved now. A project that was switched before this fix has to be switched again.
