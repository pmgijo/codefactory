---
section: fixed
---

- **Snyk, SonarQube and Wiz batches no longer stop at "Could not reproduce".** A batch of code-scan findings went through the bug pipeline's Reproduce step, and most findings (a vulnerable dependency, a query built by concatenation, a hard-coded secret) can't be shown as a failing test, so the item stopped. A batch now starts at the fix, with the scan as its evidence, also when it is retried. Its builder fixes each finding or says in the pull request why one is left, so one finding that can't be fixed no longer holds up the rest; review and a person's merge are unchanged.
