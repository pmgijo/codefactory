---
section: added
---

- **Ground truth.** The first time you switch a project to a factory mode, CodeFactory reads its manifests and configs (no model, never your source files) and starts a Read-only survey. The project's new **Ground truth** page lists the facts with the file each came from (languages and the TypeScript version, package managers, the workspace, scripts, linters and test runners, CI jobs, where tests live), proposes gates for a TypeScript project, proposes your tool configs as protected paths, and shows the survey's four drafts (architecture, conventions, how to run it, what it couldn't work out), which you approve or reject in the usual draft review. Nothing is installed or switched on: **Apply** writes the gates you tick into `.codefactory/project.json`. **Survey the project** runs it again in any mode, and when your default branch's manifests change the page shows what changed. It never holds the factory.
