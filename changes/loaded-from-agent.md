---
section: changed
---

- **What's loaded shows what the agent actually loaded.** For Claude Code it lists what the session reported at start, matched with the files found, so skills and subagents from plugins or an organisation's synced set, and its plugins, now appear. GitHub Copilot and Cline sessions list their own instruction, rule, agent and skill files (Copilot's `.github/copilot-instructions.md`, `AGENTS.md`, `CLAUDE.md`, `.github/agents/` and Claude-format skills among them) instead of nothing. A line says whether the list is the agent's report or only where it reads.
