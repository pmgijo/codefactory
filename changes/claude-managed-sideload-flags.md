---
section: fixed
---

- **Claude Code sessions start on machines whose organization disables sideload flags.** When managed settings (`disableSideloadFlags`) made Claude Code refuse `--mcp-config`, every turn stopped with "Previous turn stopped". CodeFactory now notices the refusal, hands its tools over in the working folder's `.mcp.json` instead (tokens stay in the environment, never in the file; the file is kept out of git and removed when the session ends), and starts the waiting turn again.
