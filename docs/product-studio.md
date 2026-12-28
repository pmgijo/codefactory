# Product Studio

Product Studio is the product loop in front of the factory. It is **off by default** and hidden: Code Factory looks and works exactly as without it until the server runs with

```sh
CODEFACTORY_PRODUCT_STUDIO=1 pnpm dev        # from a checkout
CODEFACTORY_PRODUCT_STUDIO=1 codefactory     # an install
```

When it's on, the sidebar's **Product** section lists Studio's pages for the project you're in, and the project's Vision and Requirements pages give way to them (Studio covers both). Every page starts with the same row: the seven steps (Current state, Vision, Sources, Synthesize, Review, Backlog, Factory), ticked once done, and one **Next** link, then a line saying what the page is for.

1. **Product vision.** The project's vision file (`.codefactory/VISION.md`, §10.1), the same one the factory scores work against. **Draft from a paragraph** has the utility model rewrite the whole file from what you write, keeping what still holds; the draft opens in the vision editor, and saving it there (with the change shown first, and the vision PR in a GitHub project) is the approval. Its goals are numbered `g1`, `g2`… for syntheses to cite.
2. **Sources.** A list of what Studio reads beside the code, each with how much evidence it gave. One **Add source** button opens a small searchable menu, and the chosen kind opens its form in a side panel; with no sources yet, the kinds show as cards. The kinds: **Paste**, **File** (.docx, .vtt, .srt, .html, .txt), **Link** (a public page), **Teams** (a meeting or chat, through the Teams sign-in), **Confluence** (a page, through the Atlassian sign-in and its MCP server, as Jira uses), **SharePoint** (a file or folder, through the Microsoft sign-in; while Studio is on, that sign-in also asks to read files), a **project file, folder or note**, and the **legacy app** (below). The first six are read the way Requirements reads its sources, with the same readers and the same form. A read source's text is tidied and masked like a brief's and kept in the data folder (`studio-sources`), never in the project. Adding a source only reads it into **evidence** (below); the **Evidence** tab lists every claim by source.
3. **Synthesize.** The one step that changes the map (below). One card shows what goes in (current state, vision, sources), what it does (evidence gathered, the panel debating the map, gaps broken down) and what came out, with the latest run, its cost and the button at the bottom. Under it, each topic the panel debated is a row with what they agreed; it opens to the draft and each specialist's answer. Earlier runs are in the menu beside it.
4. **Review.** The changes a synthesis proposed, each to accept or reject (below).
5. **Backlog.** Domain › capability › epic › story. Each capability is marked built, partial or missing, with its gap's impact (high, medium, low) and what it holds back. Each epic links to its source (a goal, a source, the code or a brainstorm), and each story carries acceptance criteria. The vision's **quality bar** is one line at the top, to open: app-wide requirements that apply to every story.
   - **Nodes**: the product in the middle with its domains around it, each a ring that fills as it is built, its capabilities as dots. Opening a domain brings it forward with its capabilities as cards on an arc and the other domains along the side; a capability opens its side panel. It fills its panel; nodes never overlap, and with more nodes than fit the panel scrolls. What waits on you sits beside the breadcrumb, and a line under the stage says what a click does.
   - **Heatmap** (the default): one column per domain, a tile per capability coloured by how far it is built (green built, amber partly, dashed not started), with what waits on you and the legacy badge on each tile. Columns wrap to the panel's width, so hundreds of capabilities still fit. A tile opens its side panel.
   - **Map**: domains with their capabilities on a canvas that zooms (buttons, Ctrl+wheel or pinch) and pans (drag, or the wheel). A domain folds to a progress bar with its high-impact gaps and what waits on you; past four domains they start folded. A capability opens a side panel with its epics and stories.
   - **List**: review. Filter by status, select several, accept or reject, and **Hand to Factory**.
   - **Brainstorm** (in a capability's panel, on the capability or any epic): ask the product strategist; it answers with thoughts and ideas shaped as stories, and the ones you pick join the backlog as proposed (for a capability, under a new epic). Earlier questions go with each new one, and later scans keep these stories until you decide.
   - **Ask the specialists** (on each epic): customer experience, policy and risk, the codebase analyst and synthetic users (the people your SOP sources describe) each review it from their angle and agree, raise a concern or object. Objections show first; nothing is merged or hidden.
6. **Studio settings.** How the studio is switched on, where its work goes, and what its agent calls cost this month and in all.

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

## Current state

The first step, before the vision: what the existing code already does, mapped once.

- **Not needed** when the repository has no real code yet (under 15 source files and 600 lines, not counting config, docs and lockfiles): the step shows as ticked, and synthesis treats every capability as missing. Once real code appears it offers **Map existing code**.
- **Units.** The repository is split into units: the apps and packages of a workspace (npm, yarn, pnpm, lerna, Maven, Gradle, .NET solutions, Go workspaces), else its top source folders, else parts of one large codebase; a small repository is one unit.
- **One agent per unit, four at a time**, reads its paths and a sample of its entry files and lists what the unit does: its purpose, features, screens, endpoints, data, outside systems and the units it uses, each with a file:line reference. A roll-up turns the units into a map of what is built: domains and capabilities across units, browsable on the page by business area or by part. Shared packages (contracts, types, config) are listed as parts but never named on a capability.
- **Kept and refreshed only where code changed.** Each unit is fingerprinted by its files' names and sizes; **Refresh** maps only changed and new units, reuses the rest and drops removed ones. Adding sources never maps the code again. The page shows when it was last mapped, units mapped and reused, and the cost.
- **Synthesis builds on it.** With real code, Synthesize asks for the current state first. The map is in the lead's brief, the units' features are code evidence, and each capability is then checked against only the code that matches it (search ranked by the units' profiles), with file:line evidence.

## Evidence and synthesis

A big project has ten sources or more, so no single source reworks the map:

- **Evidence.** Adding or changing a source reads it into short claims (requirements, rules, pain points, goals, facts), each with where it came from (a clause, section or path) and the capability on the map it backs, or "not on the map yet". The code's evidence comes from Current state. A source whose text hasn't changed since it was read isn't read again.
- **Synthesize.** A panel weighs all the evidence, the code and the vision together. The lead analyst drafts the map; in round 1 the four specialists (customer experience, policy and risk, the codebase analyst, synthetic users from the SOPs) critique it side by side; the lead revises it and names the concerns it didn't take; in round 2 only those specialists answer the revised draft; then the panel agrees. What is still disputed after round 2 waits on the Review page as **Needs your decision**, with each position. Each capability that is partly built or missing and has no epics, or has new evidence, is then broken into epics and stories with acceptance criteria the same way, three at a time. Each agent call has its own time limit (six minutes) and one more try, the second with what was wrong with the first answer; a specialist who still doesn't answer is marked and the debate goes on. Every finished step is kept, so **Cancel** stops a run and **Resume** carries on from the last step it finished, also after a restart. While it runs, the page shows which source or capability it is on, how long the step has taken and the tokens so far.
- **Review.** On an empty map the first synthesis goes straight in. After that a synthesis proposes one set of changes: new or merged capabilities, updates, new epics and stories, rewordings, and conflicts between sources (side by side, to pick one). Nothing changes until you accept; an item you decided on is only ever proposed an edit. Each change shows what it was and becomes, why, its evidence and the debate behind it.
- **Break down** (on a heatmap tile or node card with no epics, and in the capability's panel) runs the breakdown for one capability; with nothing under it yet, the result goes straight in.
- **Usage.** Every Studio agent call's tokens and cost go into Code Factory's usage ledger as Product Studio, so the Usage page shows them as their own line; each run shows its own cost.

A drafted change signal waits on the Review page the same way.

## Running a real synthesis

1. Start Code Factory with Studio on (above), and add the repository as a project if it isn't one yet.
2. Make sure an agent is installed and signed in (Settings, Agents): drafts, evidence, syntheses, brainstorms and reviews use the utility model.
3. **Current state**: **Map existing code** once (skipped for a repository with no code yet).
4. **Product vision**: if the vision file is thin, use **Draft from a paragraph**, check the draft and save it.
5. **Sources**: add the policies and SOPs (as files or folders in the repo, or read in from Teams, documents or links).
6. Check **Evidence**: each source should show its claims. Then **Synthesize**, with a **Focus** (one domain) for a big repository if you want to go domain by domain. Watch the panel under the card.
7. **Review** (after the first run), then the **Backlog**: open a capability to see why it's there, **Break down** any left without epics, accept stories, and **Hand to Factory**.

## Storage

The decisions (sources, the map, changes to review, signals, brainstorms) are one record per project (`studio_docs`), written with a `studio.doc.updated` event only when they change, so they can be rebuilt from the event log. The working data that changes many times a minute and can be read again (runs and their debates, evidence, unit profiles, the current-state map) is one file per project in the data folder (`studio-work/<project>.json`); read sources' text is in `studio-sources/`. Studio keeps summaries and file references, never copies of the code, and only the latest five runs keep their full debate. Removing a project deletes both. Studio settings shows the size of each and has **Clear current-state map** and **Clear all Studio data**; files in the repository (the vision file, the legacy inventory) stay. Where a handed story got to is never stored: it's read from GitHub's synced issues and pull requests each time the view is read.
