---
section: added
---

- **Planned features.** A feature too large to build and review in one go is planned: the agent proposes 2 to 8 ordered parts, each owning some of the feature's criteria with the test that proves them, and CodeFactory refuses a plan that leaves a criterion out. The parts are built one after another on one branch and one draft pull request; each part's gates and review (of that part's commits only) must pass before the next starts, with 2 revise rounds per part. With **Approve specs before building** on, you approve the spec and its plan together; one planned feature is built at a time per project.
- **Accept.** After the last part the reviewer checks the whole change against every criterion with evidence. A criterion not met gets a fix part on the same pull request; one it couldn't verify waits for you to confirm it (a dark factory flags it and merges). Then the pull request is marked ready and merges once.
- **The part strip.** A planned feature's page and side sheet list its parts and which part owns each criterion, with Accept's verdicts; the Board card says which part is building. Size and spend limits scale with the parts, a planned merge is always spot-checked, a drain stops at a part boundary, and Retry resumes at the part that stopped.
