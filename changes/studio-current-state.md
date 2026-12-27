---
section: added
---

- **Product Studio: Current state.** A new first step maps what the existing code already does, once: one agent per app, package or module, a few at a time, lists its features, screens, endpoints, data and outside systems with file and line, and a roll-up shows what is built across them. Refresh maps only the units whose code changed. Synthesis builds on it and checks each capability against only the code that matches it. A repository with no code yet skips the step and synthesis treats everything as new.
- **Product Studio storage.** Runs, evidence and the current-state map are kept in one file per project, never with copies of the code, and only the latest five runs keep their full debate. Removing a project deletes Studio's files, and Studio settings shows how much is kept, with **Clear current-state map** and **Clear all Studio data**.
