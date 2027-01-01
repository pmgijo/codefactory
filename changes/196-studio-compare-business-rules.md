---
section: changed
---

- **The compare weighs only business rules, and gives every rule a verdict.** Test modules and test-like features of the old app are no longer product: they are taken off the capabilities they were matched to, never scanned as modules and never compared. Each old rule is tagged with a kind, and only business rules (limits, validations, calculations, eligibility, statuses) are compared; rules only about how a screen looks or how the code runs are left out. A rule the first pass leaves without a verdict gets a focused second stage: the agent names what the new app may call it, the whole new app is searched by those names and its own words, and the rule is settled on its own. Rule ids are read loosely in agents' answers, and seed data an app loads counts as evidence.
- **Confirming a gap searches the whole new app in groups of three.** Points read as missing, different or only in the new app are confirmed three at a time, each with more code than before, one call per group. Search ranks a rule's rare words above the words every file uses, and splits code names such as `verifyIncome` into their words.
