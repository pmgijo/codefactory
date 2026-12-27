# Product Studio

Product Studio is the product loop in front of the factory. It is **off by default** and hidden: Code Factory looks and works exactly as without it until the server runs with

```sh
CODEFACTORY_PRODUCT_STUDIO=1 pnpm dev        # from a checkout
CODEFACTORY_PRODUCT_STUDIO=1 codefactory     # an install
```

When it's on, the sidebar's **Product** section lists Studio's pages for the project you're in, and the project's Vision and Requirements pages give way to them (Studio covers both):

1. **Product vision.** The project's vision file (`.codefactory/VISION.md`, §10.1), the same one the factory scores work against. **Draft from a paragraph** has the utility model rewrite the whole file from what you write, keeping what still holds; the draft opens in the vision editor, and saving it there (with the change shown first, and the vision PR in a GitHub project) is the approval. Its goals are numbered `g1`, `g2`… for the scans.
2. **Sources.** A list of what a scan reads beside the code, with when it was last scanned. One **Add source** button opens a small searchable menu, and the chosen kind opens its form in a side panel; with no sources yet, the kinds show as cards. The kinds: **Paste**, **File** (.docx, .vtt, .srt, .html, .txt), **Link** (a public page), **Teams** (a meeting or chat, through the Teams sign-in), **Confluence** (a page, through the Atlassian sign-in and its MCP server, as Jira uses), **SharePoint** (a file or folder, through the Microsoft sign-in; while Studio is on, that sign-in also asks to read files), a **project file, folder or note**, and the **legacy app** (below). The first six are read the way Requirements reads its sources, with the same readers and the same form. A read source's text is tidied and masked like a brief's and kept in the data folder (`studio-sources`), never in the project. **Run scan** reads the vision file, the sources and an outline of the code, and proposes the backlog. **Scans** lists every scan with what it read and found.
3. **Backlog.** Domain › capability › epic › story. Each capability is marked built, partial or missing, with its gap's impact (high, medium, low) and what it holds back. Each epic links to its source (a goal, a source, the code or a brainstorm), and each story carries acceptance criteria. The vision's **quality bar** shows as its own row at the top: app-wide requirements that apply to every story.
   - **Nodes** (the default): the product in the middle with its domains around it, each a ring that fills as it is built, its capabilities as dots. Opening a domain brings it forward with its capabilities as cards on an arc and the other domains along the side; a capability opens its side panel. It fills its panel; nodes never overlap, and with more nodes than fit the panel scrolls. Each node is captioned Domain, Capability, Epic or Story, a line under the breadcrumb says what a click does, and what waits on you sits beside it.
   - **Heatmap**: one column per domain, a tile per capability coloured by how far it is built (green built, amber partly, dashed not started), with what waits on you and the legacy badge on each tile. Columns wrap to the panel's width, so hundreds of capabilities still fit. A tile opens its side panel.
   - **Map**: domains with their capabilities on a canvas that zooms (buttons, Ctrl+wheel or pinch) and pans (drag, or the wheel). A domain folds to a progress bar with its high-impact gaps and what waits on you; past four domains they start folded. A capability opens a side panel with its epics and stories.
   - **List**: review. Filter by status, select several, accept or reject, and **Hand to Factory**.
   - **Brainstorm** (in a capability's panel, on the capability or any epic): ask the product strategist; it answers with thoughts and ideas shaped as stories, and the ones you pick join the backlog as proposed (for a capability, under a new epic). Earlier questions go with each new one, and later scans keep these stories until you decide.
   - **Ask the specialists** (on each epic): customer experience, policy and risk, the codebase analyst and synthetic users (the people your SOP sources describe) each review it from their angle and agree, raise a concern or object. Objections show first; nothing is merged or hidden.
4. **Studio settings.** How the studio is switched on and where its work goes.

## Legacy mapping

When the product replaces a legacy app, add the legacy app as a source: a folder in the project, another checkout on this computer, or a GitHub link (cloned once, shallow, with your own git sign-in, into the data folder). Its modules (top folders, or the children of `apps/`, `packages/` and the like) are listed under Sources, and each is scanned on its own, deeply: the utility model reads the module's code (with line numbers) and records

- **features**, each mapped to a capability on the map (or suggested by name, to place);
- each feature's **business rules**, one checkable sentence each, with a stable id (`BR-<MODULE>-001`) and the file and line that enforces it;
- the **calls to other systems** as **contracts** (`CT-<MODULE>-01`): the target, and the payload's fields with their types, enum values and where each comes from.

Each module's inventory is a JSON file in the project, `.codefactory/studio/legacy/<module>.json`, to review and commit like code. A rescan keeps every id and every decision.

On the map, a capability the legacy app covers gets a small **Legacy** badge; its colour stays the target state's, so a grey capability with the badge is a gap. Its panel shows **In the legacy app**: the features, each **carried over** (linked one-to-one to a target epic) or **retired**; a feature with neither is a gap. Each rule can be kept, **changed** (the old statement stays beside the new) or **retired** with a reason. The panel's coverage line counts rules covered, retired and gaps, and contracts whose test has merged. Above the backlog, the **Legacy app** row gives the whole coverage and lists features not on the map yet, and **Export rules** downloads the full rule inventory as a spreadsheet (CSV).

When a story is handed over, its epic's carried-over rules become acceptance criteria that keep their ids (a changed rule shows what it was), its retired rules are listed with their reasons, and each contract adds a criterion that the new code sends the same payload as the legacy code did, with the contract's fields spelled out.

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
