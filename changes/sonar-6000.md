---
section: fixed
---

- **The Security tab and the factory see past the first 500 SonarQube issues.** CodeFactory now reads SonarQube page by page, up to 6,000 issues, and keeps them with the project. When the most severe issues are all being fixed, the next ones show with "Hide being fixed" ticked, and the factory can take them. Refresh reads them again, adding new issues and dropping closed ones. The list shows the 500 most severe that match the filters at a time.
