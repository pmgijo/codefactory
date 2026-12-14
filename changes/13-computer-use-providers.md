---
section: added
---

- **See which agents can drive the browser.** Claude Code, GitHub Copilot and Cline now report computer-use support (`browser_mouse`, `browser_select`, `browser_upload`). Settings › Models & providers tags them with "Computer use", and the model picker's provider tooltip says so. Copilot and Cline report it only when they accept CodeFactory's MCP server. Sessions on a Docker or Upstash Box runner never report it, because those runners have no browser yet.
