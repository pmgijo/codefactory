---
section: added
---

- **A restricted network for Docker sandboxes.** A project whose sessions run in Docker can now pick **Restricted** under **Where sessions run**: each new container then reaches only GitHub, the npm registry, the agents' model APIs and the hosts you add (an internal registry mirror, for example), through a small proxy of its own. Anything else is refused, and the refusal names the host and where to allow it. It chains through your machine's HTTP proxy on a corporate network. The network stays **Open**, as before, unless you pick it.
- **A kill switch for sandboxes.** **Settings → General → Docker sandboxes** turns every Docker project back to running new sessions on this machine at once, without changing the projects' own choice.
- **Docker sandboxes on a corporate network.** **Settings → General → Docker sandboxes** now has **Sandbox proxy** (found by itself from your machine's proxy setting, or a local proxy on port 3128 on Windows), **Corporate certificates** and **Check sandbox network**. **Capture** reads the certificates your company's proxy uses to inspect HTTPS, including an intermediate the proxy doesn't send, and shows who issued them. Once you press **Trust these**, new sandboxes trust them for git, Node, curl and Python. **Check** tests HTTPS from a container and says what to fix. **Remove** stops trusting them.
