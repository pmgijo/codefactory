---
section: added
---

- **Lessons into gates** (off by default): with it on, a factory reviewer that records a lesson can propose a one-line command that checks it, and **Make it a gate** in the panel's Lessons writes that command (or your own) into `.codefactory/project.json` as a pull-request check. Nothing is committed for you; switching it off stops new proposals and leaves checks you wrote in your file until you remove them.
