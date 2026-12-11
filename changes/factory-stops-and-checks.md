---
section: fixed
---

- **Work stopped on purpose stays out of Needs you.** Factory work an Assistant or you stopped with a reason (waiting on other work, superseded) no longer shows under **Needs you** or in the digest's "Waiting on you", unless it still has an open pull request.
- **The spend cap keeps a builder's pull request.** When the per-item spend cap stopped a builder that had already opened its pull request, the item lost track of it and **Retry** built the work again next to the open one. The item now keeps the pull request, and Retry reviews it.
- **A pull request closed on GitHub leaves the merge checks.** The factory panel no longer reports CI to wait on for a pull request that was closed or merged by hand.
