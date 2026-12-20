---
section: added
---

- **Keep sandboxes ready** (off by default). Turn it on under **Settings → General → Docker sandboxes** and CodeFactory keeps a few Docker sandboxes started and idle (2 by default, up to 4), shaped like the last one a session used, so new sessions in containers start without waiting for a container. An idle sandbox holds no clone, key or sign-in until a session takes it. Turning it off, or a smaller number, removes the idle ones at once, and they go when CodeFactory stops.
