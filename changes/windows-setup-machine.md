---
section: added
---

- **`codefactory setup-machine` sets up a Windows laptop on a corporate network in one command.** It turns on WSL's mirrored networking, finds your proxy and Git Credential Manager, captures your proxy's certificates and asks you once to confirm who issued them, then sets up git, npm, the trust store and Windows sign-in inside WSL, including your Windows `.npmrc`, a Windows-style npm prefix and corepack with a private registry. It can clone repositories into WSL and ends with a check that includes a Docker sandbox. It needs no admin rights, backs up what it edits, can run again safely, and `--dry-run` only shows what it would change. See `docs/windows-setup.md`.
