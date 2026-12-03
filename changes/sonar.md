---
section: added
---
- SonarQube and SonarCloud: when a pull request's Sonar check fails, the PR panel shows the quality gate's failing conditions, issues and hotspots, and the agent that owns the pull request gets them in its CI failure message. Set the server and token under Settings › SonarQube and each project's keys (one per app in a monorepo, found from `sonar-project.properties` and workflows) under the project's Settings.
