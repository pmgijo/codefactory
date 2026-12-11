---
section: fixed
---

- **Chief and the Assistant hand bugs to an agent instead of looking into them themselves.** Asking Chief why something fails ("why does this API error on the dev server?") used to make Chief, and then the project's Assistant, try to investigate with their read-only access. They can't run the app, call its APIs or read its logs, so the attempt failed. Bug reports and questions about how a project's code behaves now go to the project's Assistant, which starts an agent session for them,, and Chief tells you which session is on it. When you don't name the project, Chief works it out from what you wrote (an app name, a repository, a folder, an API route, a file) and its search of your projects' folders, and asks only when several projects match or none does. Chief and Assistants that are already running get this the next time they start.
