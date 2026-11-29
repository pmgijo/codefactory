---
section: added
---

- **Send Claude Code and GitHub Copilot through your company's Portkey gateway.** A new **Model gateway** section in Settings › Providers takes the gateway address and API key (kept in the OS keychain), with an optional Portkey provider slug and model. Turn it on and new Claude Code and Copilot sessions, and the side jobs that use Claude, call the gateway instead of their providers directly. It is off by default, so nothing changes outside a company network. Other providers keep using their own service, and Settings says which is which. See [Using a company model gateway](docs/model-gateway.md).
