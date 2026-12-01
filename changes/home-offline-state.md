---
section: fixed
---

- **Home no longer shows zeros while the server is down.** It says "Connecting…" for a moment, then that it can't reach the CodeFactory server and how to start it (`codefactory`, `pnpm dev` from a checkout, or the desktop app's own restart); Chief's dock says the same instead of offering a composer that can't send. A page opened before the server started now picks it up by itself, without a reload.
