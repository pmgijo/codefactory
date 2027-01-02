---
section: changed
---
- Product Studio's compare asks up to eight parts of a capability at once instead of two. When the model's provider throttles it (a rate limit or a 429), it slows to six, four, then two, waits briefly and asks that part again rather than failing it, and speeds back up once calls go through. A throttle no longer stops the compare; only a real failure does.
