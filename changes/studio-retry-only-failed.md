---
section: fixed
---

- **Retry asks only the capabilities that failed.** "Retry the failed ones" no longer also starts every capability not compared yet, so it sorts and compares only the failed ones; the rest wait for the next compare, which still includes any that failed. A failure kept for a capability with no old features left to compare is cleared, since there is nothing to retry.
