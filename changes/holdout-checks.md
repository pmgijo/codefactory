---
section: added
---

- **Holdout checks.** Turn on **Holdout checks** in a factory's settings and the independent reviewer writes acceptance tests of its own for each criterion, runs them, and reports a result per criterion. CodeFactory keeps the tests from the builder: a failed check goes back naming the criterion and what was seen, never the test, and every later review of the same work runs the same tests again. An approval over a failed holdout check is refused. Off by default.
