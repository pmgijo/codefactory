---
section: changed
---

- **The gate rail reads as a stepper.** Each step of a work's flow is a node with one round icon for its state: a filled check when it passed, an amber dot when it waits on you, a spinner while it checks, a red ✗ when it failed, a dashed or slashed ring when it was skipped or is off, and a hollow ring when it hasn't been reached. The line between nodes fills up to where the work is. Click a node to see what its gate checked.
- **The rail says what to do next.** One line says where the work stands, such as "Gates failing: Tests", "Waiting on you: How should failed webhooks be retried?" or "Ready to merge", with one button for it: Show failures, Answer, Retry review, Merge (through the gated merge, so Merge anyway still applies) or Turn on the checks.
- **A compact rail under the session's header.** The headline, a thin bar with a segment per step (hover or focus one for its state and note) and the action, on one line. The full stepper is in the GitHub panel's "Gates and review", now also before a pull request: each step has a card with its gates as chips that open their output, the review's outcome and reviewer, what merging still needs, the question waiting for you, and times where they are recorded. Finished steps fold to one line; Show all opens them. A factory item's page shows the headline above its rail.
