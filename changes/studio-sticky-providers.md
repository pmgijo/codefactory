---
section: changed
---

- **Each capability stays on one provider.** When a job's calls are spread over Claude and GitHub Copilot, each capability (or part of the code, for the code reads) is given one provider, balanced by their numbers, and its calls stay there so that provider's prompt cache stays warm. A call spills to the other only while its own is full, and a capability moves over when its provider is out of budget, failing its health check or switched off. The compare's list of capabilities running shows each one's provider, in two or three columns where there is room. The sidebar's dot for a running compare is on Gap analysis, the same as the row over Studio's pages.
