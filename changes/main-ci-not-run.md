---
section: fixed
---

- **CI that never ran on the default branch no longer files an issue.** GitHub marks jobs it didn't start (Actions billing, a spending limit) as failed, and the factory used to open a "Fix failing … on the default branch" issue for each such commit. Now those checks don't count as failures: nothing is filed, and the inbox says CI on the default branch didn't run.
