---
section: added
---

- **Reset on the Security tab frees issues stuck as "being fixed".** Factory batches, automation runs and fix sessions kept their issues marked, or out of the next batch, even after their sessions were cleaned up and when their merged pull request didn't fix them. **Reset**, next to **Refresh**, frees every issue held by a fix with no open pull request and no session at work, merged ones included, and clears what kept them out (a rejected batch, the 14 days after a merge, the two tries before an issue is left to a person), so the factory takes them again. Unfinished batches are rejected. Scan the main branch first, so a fix that worked isn't taken again.
