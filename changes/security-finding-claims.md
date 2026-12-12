---
section: added
---
- The Security tab tags each issue that a fix already holds (a factory batch, an automation run or a fix session) with where that fix stands (fixing, PR open, merged and waiting for the next scan, failed) and links to its session and pull request. **Hide being fixed** leaves those issues out, and an issue whose fix is still going can't be picked again.
- The factory, the fix automations and **Fix with a session** now share one list of claimed findings, so an issue picked by one of them is never handed to another while its fix is on the way.
