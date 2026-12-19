---
section: added
---

- **Claude Code in Docker sandboxes through your model gateway** (off by default). Turn on **Agents in sandboxes** under **Settings → General → Docker sandboxes**: CodeFactory finds your gateway on this machine (its own model gateway settings, or the gateway your Claude Code settings point at) and shows what it found. **Set up** installs Claude Code for sandboxes in one step and checks that a container reaches the gateway. Each session gets the gateway key when it starts, never in the image, and the gateway keeps enforcing your budget. Switch it off to run those sessions on this machine again.
