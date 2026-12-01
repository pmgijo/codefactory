---
section: changed
---

- **Merging a session's pull request in CodeFactory is refused while its gates are red or haven't finished.** The pull request panel's **Squash and merge** and the inbox's **Merge** now say "Gates are red" or "Gates haven't finished" and name what stands in the way. **Merge anyway** asks for a reason, merges, and records the reason on the pull request's gates for that commit only. Gates that are off or passed refuse nothing, and the factory's own merge is unchanged.
