---
section: added
---

- **Non-material changes only, for the dark factory's scout.** A new switch in the scout's settings, on by default. The scout builds on its own only fixes, refactors, tests, docs and security work. Anything that changes what users see or rely on (a feature, UI, a public API or option, stored data, permissions) is filed as a proposal: a held GitHub issue that shows under Intake with **Accept**, or that you decline by closing it. Each issue is checked by its type, the scout's own statement, the review area it came from and the utility model, and the reviewer rejects a pull request from the scout that changes more than it says. Issues people file are never affected.
- **The scout looks where it matters, in order.** Two new review areas, **Architecture** (drift from the intended design, read against the project's design docs) and **Completeness** (logic gaps in what was built, against its acceptance criteria). The scout looks for gaps against the vision first, then architecture, security, logic gaps and the rest, and prefers areas nobody has reviewed lately.
- **Fewer empty scout rounds.** An area reviewer that finds nothing has to say what it checked, and the scout sees it. After two rounds in a row that file nothing, the scout waits twice as long before the next one each time, up to a day; its card says so.
