---
section: fixed
---

- **GitHub issue sync no longer misses changes.** The sync could skip an issue GitHub listed late, or a change (such as a close) in the same second as CodeFactory's own write, so the factory and Assistants kept working from an issue that had moved on. Each poll now looks two minutes behind its last position and compares every issue it gets back, and a person's comment posted just before CodeFactory labels, triages or comments on an issue is still picked up.
