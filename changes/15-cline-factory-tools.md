---
section: fixed
---

- **Factory sessions on Cline get CodeFactory's tools.** Cline only connects to stdio MCP servers, so it never received CodeFactory's own server, and its factory sessions couldn't call `finish`, `factory_submit_analysis` or `factory_submit_review`. Agents without HTTP MCP support now reach CodeFactory's server through a small stdio bridge that only connects to 127.0.0.1 and keeps the session token off the command line. The factory also no longer gives work to a provider whose sessions can't get CodeFactory's tools.
