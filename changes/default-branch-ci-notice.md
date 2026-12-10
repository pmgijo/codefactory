---
section: changed
---

- **Default-branch CI failures no longer create repair issues.** The factory reports them in the inbox instead, avoiding duplicate issues and agents when several factories watch the same repository. Failed checks on an open factory PR still go back to its builder.
