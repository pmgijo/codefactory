# Product Studio

Product Studio is the product loop in front of the factory. It is **off by default** and hidden: Code Factory looks and works exactly as without it until the server runs with

```sh
CODEFACTORY_PRODUCT_STUDIO=1 pnpm dev        # from a checkout
CODEFACTORY_PRODUCT_STUDIO=1 codefactory     # an install
```

When it's on, the sidebar's **Product** section lists Studio's pages for the project you're in, and the project's Vision and Requirements pages give way to them (Studio covers both):

1. **Product vision.** The project's vision file (`.codefactory/VISION.md`, §10.1), the same one the factory scores work against. **Draft from a paragraph** has the utility model rewrite the whole file from what you write, keeping what still holds; the draft opens in the vision editor, and saving it there (with the change shown first, and the vision PR in a GitHub project) is the approval. Its goals are numbered `g1`, `g2`… for the scans.
2. **Sources.** What a scan reads beside the code: files and folders in the project (policies, SOPs, docs), pasted notes, and **meetings, chats, mail, documents and links**, read the way Requirements reads its sources (pasted text, a .docx/.vtt/.srt/.html/.txt file, a public link, a Teams meeting or chat through the Teams sign-in). A read source's text is tidied and masked like a brief's and kept in the data folder (`studio-sources`), never in the project. **Run scan** reads the vision file, the sources and an outline of the code, and proposes the backlog. **Scans** lists every scan with what it read and found.
3. **Backlog.** Domain › capability › epic › story. Each capability is marked built, partial or missing, with its gap's impact (high, medium, low) and what it holds back. Each epic links to its source (a goal, a source, the code or a brainstorm), and each story carries acceptance criteria. The vision's **quality bar** shows as its own row at the top: app-wide requirements that apply to every story.
   - **Map**: domains with their capabilities on a canvas that zooms (buttons, Ctrl+wheel or pinch) and pans (drag, or the wheel). A domain folds to a progress bar with its high-impact gaps and what waits on you; past four domains they start folded. A capability opens a side panel with its epics and stories.
   - **List**: review. Filter by status, select several, accept or reject, and **Hand to Factory**.
   - **Brainstorm** (in a capability's panel, on the capability or any epic): ask the product strategist; it answers with thoughts and ideas shaped as stories, and the ones you pick join the backlog as proposed (for a capability, under a new epic). Earlier questions go with each new one, and later scans keep these stories until you decide.
   - **Ask the specialists** (on each epic): customer experience, policy and risk, the codebase analyst and synthetic users (the people your SOP sources describe) each review it from their angle and agree, raise a concern or object. Objections show first; nothing is merged or hidden.
4. **Studio settings.** How the studio is switched on and where its work goes.

## How Requirements maps onto Studio

A requirement is one story, at the story level: its Given/When/Then lines are the story's acceptance criteria, Must/Should/Could sets the gap's impact, and its citations are the epic's source. A non-functional requirement that applies to the whole app goes into the vision's quality bar instead, and from there onto every handed story. No new level is added.

## Hand-off

Handing over accepted stories raises one GitHub issue per story, labelled for the factory (`codefactory-factory` and its type label) with the acceptance criteria as a checklist, followed by the quality bar. The factory takes labelled issues in as usual, so nothing in the factory changed. The story then follows the issue: **waiting** until a pull request links it, **PR open**, then **merged**. A capability whose stories have all merged shows as built (green) on the map. Hand-off needs a GitHub project; the factory builds the issues once the project runs in a factory mode.

When the project is linked to Jira (Code Factory's existing Jira sign-in), each handed story is also raised as a Jira story, under a Jira epic made for its epic, with the GitHub issue's link. Jira is a mirror: if it refuses, the issues are raised all the same and the hand-off says why.

## Running a real scan

1. Start Code Factory with Studio on (above), and add the repository as a project if it isn't one yet.
2. Make sure an agent is installed and signed in (Settings, Agents): drafts, scans, brainstorms and reviews use the utility model.
3. **Product vision**: if the vision file is thin, use **Draft from a paragraph**, check the draft and save it.
4. **Sources**: add the policies and SOPs (as files or folders in the repo, or read in from Teams, documents or links).
5. **Run scan** with a **Focus** for a big repository, such as one domain, so the code outline and the answer stay in one request. Scan domain by domain.
6. **Backlog**: read the map, review in the list, brainstorm and ask the specialists where it helps, accept, and **Hand to Factory**.

## Storage

One record per project (`studio_docs`), written whole with a `studio.doc.updated` event after every change, so it can be rebuilt from the event log. Read sources' text lives in the data folder, not in the record. Where a handed story got to is never stored: it's read from GitHub's synced issues and pull requests each time the view is read.
