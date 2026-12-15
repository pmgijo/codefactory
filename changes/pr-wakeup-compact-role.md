---
section: fixed
---

- An Assistant or the orchestrator whose context has grown past about 150k tokens is compacted before it is woken for PR and session notices, so a wake-up for a routine update no longer re-reads a huge conversation on every model call.
