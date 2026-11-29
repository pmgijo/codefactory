---
section: changed
---

- **The software factory and the dark factory are no longer marked experimental.** The "experimental" badge is gone from the mode picker, the factory panel and the Factory view, and the docs no longer call them experimental. They work as before, and still need a GitHub project, a vision and a daily budget. Assisted stays the default for new projects, and the docs still suggest starting on a test repository with a budget set.
- **The factory status no longer carries an `experimental` field.** `GET /api/projects/:id/factory` and the response to changing a project's mode drop it. Nothing in CodeFactory read it except the badge.
