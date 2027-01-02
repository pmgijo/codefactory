---
section: fixed
---

- **Saving on Windows.** A save no longer fails with "EPERM: operation not permitted, rename" when antivirus or the search indexer has the file open for a moment: CodeFactory waits and tries again, then writes the file in place. In Product Studio, an agent's note that runs longer than allowed is shortened instead of losing the whole map of what the code does, and errors read as one plain line instead of raw validation output.
