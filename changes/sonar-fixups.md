---
section: fixed
---

- **The factory fixes the Sonar issues its own PRs bring in.** A PR that touches a protected area is handed to you only once its CI is green, so new SonarQube issues get fixed first. Sonar issues keep getting fix rounds past the usual limit while each round changes what Sonar reports, and a PR already waiting for you or marked failed goes back to its builder when Sonar finds new issues on it.
