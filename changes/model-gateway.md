---
section: added
---

- **Send the utility model's side jobs through your company's Portkey gateway.** A **Model gateway** section in Settings › Models & providers, next to the Utility model, takes the gateway address and API key (kept in the OS keychain), with an optional Portkey provider slug and model. It is off by default, so nothing changes outside a company network. Claude Code agent sessions use it only when `~/.claude/settings.json` sets no address of its own, and GitHub Copilot and Cline use their own sign-in. See [Using a company model gateway](docs/model-gateway.md).
- **One place for model and provider settings.** The Utility model settings moved into Settings › Models & providers, which replaces the separate Providers and Utility model pages.
