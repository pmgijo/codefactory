---
section: added
---

- **Agent sessions switch between Claude and GitHub Copilot when a provider fails**, under the existing **Switch provider automatically when a limit is hit**. A key the model gateway rejects is read again from the keychain and the session continues, with no runner restart. A usage limit or gateway budget, a sign-in that keeps failing, or a gateway that keeps failing moves the work to the other provider in a new session on the same branch, with a brief of what was done. New sessions start on the provider that works until the one you chose works again, which CodeFactory checks every few minutes without sending a prompt. Settings shows which provider is in use and why.
