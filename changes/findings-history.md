---
section: changed
---

- **The Automated Workflow remembers what it did with each Snyk, SonarQube or Wiz finding.** The builder of a batch now reports each finding as fixed, or left with the reason, and later batches use that, since the tool takes a while to rescan a merged fix. A fixed finding is left alone for 14 days. A finding left on purpose (a false positive, no fixed version yet), or one in a batch a person rejected, is taken again only once the tool reports it differently, for example when a fixed version appears. After two tries that the tool still reports, a finding is left to a person. Each new batch's note says how many findings were held back and why.
- **The Security tab shows what the factory did with each finding.** An issue the factory's builder left on purpose is tagged **left on purpose**, and one in a batch a person rejected is tagged **rejected** for 14 days. Neither stops you fixing it yourself, and the automations leave those issues alone.
- **The Security tab keeps the last report it read.** After a restart it shows that report, with when it was read, instead of asking Snyk, Wiz and SonarQube again; **Refresh** reads them again.
