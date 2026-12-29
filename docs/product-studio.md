# Product Studio

Product Studio is the product loop in front of the factory. It is off unless the server runs with `CODEFACTORY_PRODUCT_STUDIO=1`. Switched off, its routes answer 404 `studio_off`, the factory never reads its backlog, projects keep their Vision and Requirements tabs, and the Microsoft sign-in doesn't ask to read SharePoint files.

Switched on, the sidebar's **Product** section lists Studio's four steps for the project you're in, which take the place of the project's Vision and Requirements tabs (Studio covers both). Every page carries the same four steps as one thin row of chevrons: ticked once done, the current one filled, the next one to do in the accent colour. Each page says in one line what it is for and, when there is something to do elsewhere, what comes **Next**, worked out from what is really done (`studio-steps.ts`), not from the page's place in a list.

| Step | Pages | What the person does |
|---|---|---|
| **Discovery** | Target vision, What exists, Sources | Say what the project is; brainstorm what it should become; let Studio read what exists; optionally add documents |
| **Gap analysis** | Gap analysis | Press **Find the gaps** |
| **Decisions** | Decisions | Say yes or no to each gap, most valuable first |
| **Backlog** | Backlog | Send accepted stories to the factory |

The first question is **what you are doing with the project**: modernising an old app, improving the app in the repository, or building something new. It decides what "What exists" asks for, and can be changed later. It stays in the title row as **Project type**, a small menu that says what each choice means; while an old app is added the project is a modernisation, and the menu can remove that app (its website and its code separately).

1. **Target vision.** Where the product should end up, settled before looking at what exists so the current app doesn't limit it. The project's vision file (`.codefactory/VISION.md`, §10.1), the same one the factory scores work against. Without a file the page is a **brainstorm** (`vision-talk.ts`): the person says what they want, and the utility model asks one question at a time and suggests what may be missing, until who uses it, what they can do, the rules, who is told what, the scope and the quality are covered. A suggestion counts only once the person says yes; no and later go under Out of scope. It also asks about **what looks unfinished in the code** (`code-clues.ts`): a page with only its title, an empty labelled place, made-up data, "coming soon", a part switched off, a link to a page that isn't there, plus what What exists found unfinished once it has run. The files are searched without an agent, so this works before What exists; each spot is raised at most once, and the question or suggestion is marked **Seen in your code**. These only add questions: what the person wants still decides the vision. It can be left and carried on, and **Draft the vision** works at any point. **Draft from a paragraph** has the utility model rewrite the whole file from what you write, keeping what still holds; the draft opens in the vision editor, and saving it there is the approval. In a GitHub project saving also opens a pull request with the file: the dialog says so before you save, and the result names the pull request, or why there is none. Its goals are numbered `g1`, `g2`… for comparisons to cite. Each goal is checked for being specific enough to compare the code with (`vision-check.ts`), after a draft, after a save, or on request: a goal that is too general shows what it leaves open and clearer goals to use instead. A waiting draft is also compared with what the person said (`vision-words.ts`), because the agent that wrote it doesn't notice its own slips: a goal that uses a different term, decides something they left open, or rests on the agent's own words in the brainstorm is listed with their words and a closer goal, until the draft is saved. The check only advises. With a file, the page leads with the goals as one compact list: a row per goal with a chip (**Checkable**, **Too general**, **Not checked**, or a draft's goal to check the wording of), the first one that needs a look open with why and goals a test can prove, **Use these instead** per goal and **Use all suggestions** for every one; picking one opens the editor, unsaved. The vision document is folded under them, with its sections when opened. Studio's agents read the goals, out of scope, quality bar, protected areas, what isn't decided, principles and users whole, and only the background is cut past 8,000 characters (`visionForReading`); the page names a section only when it really wasn't read in full.
2. **What exists.** This app's code (below) and, when modernising, the old app first.
3. **Sources** (optional). What Studio reads beside the code, each with how much evidence it gave. One **Add source** button opens a small searchable menu, and the chosen kind opens its form in a side panel; with no sources yet, the kinds show as cards. The kinds: **Paste**, **File** (.docx, .vtt, .srt, .html, .txt), **Link** (a public page), **Teams** (a meeting or chat, through the Teams sign-in), **Confluence** (a page, through the Atlassian sign-in and its MCP server, as Jira uses), **SharePoint** (a file or folder, through the Microsoft sign-in; that sign-in also asks to read files), and a **project file, folder or note**. The first six are read the way Requirements reads its sources, with the same readers and the same form. A read source's text is tidied and masked like a brief's and kept in the data folder (`studio-sources`), never in the project. Adding a source only reads it into **findings** (below); the **Findings** tab lists every claim by source.
4. **Gap analysis.** The one step that proposes changes to the map (below). One card shows what goes in, what happens and what comes out, with the latest run, its cost and the button at the bottom. Under it, each topic the panel debated is a row with what they agreed; it opens to the draft and each specialist's answer. Earlier runs are in the menu beside it.
5. **Decisions.** Questions only the person can settle, then the five most valuable gaps, then the rest by area, folded (`review-tiers.ts`). On a phone a gap opens over the list.
6. **Backlog.** Domain › capability › epic › story. Each capability is marked built, partial or missing, with its gap's impact (high, medium, low) and what it holds back. Each epic links to its source (a goal, a source, the code or a brainstorm), and each story carries acceptance criteria. The vision's **quality bar** is one line at the top, to open: app-wide requirements that apply to every story.
   - **Heatmap** (the default): one column per domain, a tile per capability coloured by how far it is built (green built, amber partly, dashed not started), with what is missing on it. One row of small labels with their counts filters it (built, partly built, high impact, needs your yes). Columns wrap to the panel's width, so hundreds of capabilities still fit. A tile opens its side panel.
   - **List**: filter by status, select several, accept or reject, and **Send to factory**.
   - **Brainstorm** (in a capability's panel, on the capability or any epic): ask the product strategist; it answers with thoughts and ideas shaped as stories, and the ones you pick join the backlog as proposed (for a capability, under a new epic). Earlier questions go with each new one, and later runs keep these stories until you decide.
   - **Ask the specialists** (on each epic): customer experience, policy and risk, the codebase analyst and synthetic users (the people your SOP sources describe) each review it from their angle and agree, raise a concern or object. Objections show first; nothing is merged or hidden.
7. **Studio settings.** Where the studio's work goes, and what its agent calls cost this month and in all.

Any waiting gap or question has an **ask box**: the person asks what it means in their own words and one agent answers plainly from the change, its options, its evidence and the debate (`explain.ts`, `POST …/changes/:id/ask`). It decides nothing, and the exchange stays with the change until a new run replaces it.

Every source says **what it is for** (`source-use.ts`), with an optional note in the person's words. *What people need* and *Rules to follow* can point at a gap. *Style to follow* and *Background* never do: both guide the panel, and a style is also written into each handed story, with its link, for whoever builds it. Studio reads a source's words only, not its look. Changing the purpose reads the source again.

On **Home**, the **Progress** panel shows every project at a glance: a ring for how much of the product is built, four segments for the steps above, and its open and recently merged pull requests (`GET /api/overview`, counts only). A project never analysed shows its pull requests only.

## Modernising the old app: a website

Give the old app's web address and Studio reads it as people see it (`site-crawl.ts`): public pages of that host only, following `robots.txt`, nothing signed in to and no form submitted. It opens up to 80 or so pages, a few of each kind, and counts the rest as more of the same. From the pages the utility model lists what people can do there, joins repeats, and keeps at most 80 items (`current-app.ts`).

Once this app's code is mapped, each item is checked against it (`verify.ts`, below) into the **modernisation checklist**, with one line on whether people can switch over yet:

- **Missing** and **Partly there** become findings for the next comparison (`site:<item>`), so they can turn into work.
- **Check yourself**: the code settled it neither way. It never becomes work by itself.
- **Working** needs nothing.
- **Leave out** drops an item on purpose: it no longer counts as a gap, also after the site is read again.

An old app whose code you have is read more deeply, as below.

## Modernising the old app: its code

When you have the old app's code, give that too, or instead: with one of them added, **Add the old code** or **Add its website** in What exists adds the other, and each can be removed on its own. The code is a folder in the project, another checkout on this computer, or a GitHub link (cloned once, shallow, with your own git sign-in, into the data folder). Its modules (top folders, or the children of `apps/`, `packages/` and the like) are listed under What exists, and each is scanned on its own, deeply: the utility model reads the module's code (with line numbers) and records

- **features**, each mapped to a capability on the map (or suggested by name, to place);
- each feature's **business rules**, one checkable sentence each, with a stable id (`BR-<MODULE>-001`) and the file and line that enforces it;
- each feature's **steps**, how a person reaches it and goes through it;
- the **calls to other systems** as **contracts** (`CT-<MODULE>-01`): the system, the endpoint, and the payload's fields with their types, enum values and where each comes from.

While it reads, a list shows each module waiting, being read (with how many of its parts), done or failed, and what was found in it. Each module's inventory is a JSON file in the project, `.codefactory/studio/legacy/<module>.json`, to review and commit like code. A rescan keeps every id and every decision.

**Compare** (`parity.ts`) then checks each capability with features mapped to it:

| Compared | What has to hold |
|---|---|
| Business rules, validations, calculations, errors | The same outcome for the person |
| Sets of values (statuses, types) | The new app may use its own names, but each old value needs a new one; the values are listed side by side with where the code converts them |
| Ways through | A person can still reach and finish it; another route is fine |
| Calls to other systems that stay as they are | **Exactly the same** (`downstream.ts`): endpoint, field names, types, values and where each comes from |
| How data is stored | Not compared |

For a call, an agent only records what the new code sends; the code compares it. The new app's own value has to be turned back into the one the other system knows: a value sent unconverted, converted wrongly or never sent is a difference. **Systems it calls** lists every system, where you say which ones **change too**; calls to those aren't compared. The next gap analysis turns what one call gets wrong into one bug, whose acceptance criteria name the exact values.

Everything else that differs becomes work in the same run (`parity-work.ts`). A live feature that matches nothing on the map is looked for in the new code first, so one that is there under another name is never reported missing. One agent call then groups the differences by what would fix them, titles each group as an action and scores it. The code checks that every difference ends up in one piece of work or is listed on the run as left out, with why. In **Decisions**, each piece shows all it settles, the old app beside the new app, with a table of the values.

On the map, a capability the old app covers gets a small **Old app** badge; its colour stays the target state's, so a grey capability with the badge is a gap. Its panel shows **In the old app**: the features, each **carried over** (linked one-to-one to a target epic) or **retired**; a feature with neither is a gap. Each rule can be kept, **changed** (the old statement stays beside the new) or **retired** with a reason. The panel's coverage line counts rules covered, retired and gaps, and contracts whose test has merged. Above the backlog, the **Old app** row gives the whole coverage and lists features not on the map yet, and **Export rules** downloads the full rule inventory as a spreadsheet (CSV).

When a story is handed over, its epic's carried-over rules become acceptance criteria that keep their ids (a changed rule shows what it was), its retired rules are listed with their reasons, and each contract adds a criterion that the new code sends the same payload as the current code does, with the contract's fields spelled out.

## One area at a time

A codebase of millions of lines is worked through in parts, on the Gap analysis page.

- An **area** is a part of the business that would be switched over as one piece. It holds several capabilities (a capability holds features), and its code often runs across apps. In a repository of several apps an **app** can be taken instead.
- **Find the areas** (`outline.ts`, `area-find.ts`) lists the folders, pages and endpoints of both sides from the files, without reading the code, and one agent call groups them and matches the old app's folders to them. Change an area's name or folders with its pencil; finding the areas again leaves the ones you changed alone.
- **Analyse** (`areas.ts`) reads that area's folders on both sides, compares the two and runs a gap analysis on it alone. It replaces what waits on the area's capabilities and leaves the other areas' gaps as they are.
- Each row shows how much was read and how much of it was unchanged, what waits for you, and the differences by type. The project's Overview and Home count the areas done.
- **Find the gaps** over the whole product needs all of the code read, so after single areas it offers to read the rest first.

## How Requirements maps onto Studio

A requirement is one story, at the story level: its Given/When/Then lines are the story's acceptance criteria, Must/Should/Could sets the gap's impact, and its citations are the epic's source. A non-functional requirement that applies to the whole app goes into the vision's quality bar instead, and from there onto every handed story. No new level is added.

## Hand-off

**Send to factory** puts each accepted story straight into the factory's queue as a feature or a bug, with its acceptance criteria and the quality bar. No GitHub issue is made. Each also says where to change it (the apps and files its code evidence sits in), the sources and policy clauses behind it, a rough size and the stories it builds on (`handoff-plan.ts`). They go in an order that respects what depends on what: a story whose apps use the apps of another waiting story goes after it, and its factory score is kept below that story's, so the factory keeps the order too. Then the highest impact goes first, and the smaller of two equal ones. The story then follows its work item: **waiting**, **building**, **PR open**, then **merged**. A capability whose stories have all merged shows as built (green) on the map.

The factory builds them once the project runs in a factory mode. While it is off, the backlog and the Send panel say so, and **Turn on the factory** opens the mode settings on Automated Workflow, showing what is still missing, such as a daily budget.

To skip pressing Send, pick **Product Studio backlog** under **Take work from** in those settings. The factory then takes accepted stories by itself in the same order: only as many as can start soon, an epic's stories one at a time, each after the one before it merged or closed, and a story that builds on another only once that one has merged or closed. The rest stay in the backlog, where you can still change them.


**The old app's rules for all factory work.** In a project whose old app has been mapped (that is the only switch), every factory item, from GitHub, Jira, Sonar, Snyk or Wiz too, gets the old app's rules for what it touches in its builder's and reviewer's brief (`item-legacy.ts`). The files the item names, and any capability it names, are looked up on the map; the old features behind those capabilities give their business rules with ids and legacy file:line, the retired rules not to build, and their downstream contracts. The agent is told to keep each rule true and to name any rule it has to change in the pull request. When the old app's folder is on this machine, it may open a rule's file:line there, but it never reads the old app on its own: the map is the reviewed version. Studio's own stories already carry these rules, so nothing is added to them.
## Reading this app's code

What the existing code already does, read once and kept.

- **Not needed** when the repository has no real code yet (under 15 source files and 600 lines, not counting config, docs and lockfiles): the step shows as ticked, and a comparison treats every capability as missing. Once real code appears it offers **Read the code**.
- **Units.** The repository is split into units: the apps and packages of a workspace (npm, yarn, pnpm, lerna, Maven, Gradle, .NET solutions, Go workspaces), else its top source folders, else parts of one large codebase; a small repository is one unit.
- **Every file, not a sample** (`code-read.ts`). A unit's code files go to agents in pieces, a folder's files together, until all are read; the page says how many files were read of how many there are. Packages with nothing of their own for users are only skimmed. Each batch lists what works for people and what is **unfinished**, with file and line.
- **Lists come from the files themselves** (`inventory.ts`): screens, endpoints and stored data by their frameworks' conventions, and links to pages that don't exist.
- **Unfinished claims are looked at twice** (`code-confirm.ts`): each again beside the lines it points at, so an old comment or sample data doesn't count.
- **One map.** A roll-up turns the units into business areas and their capabilities, without plumbing such as health checks or shared code.
- **Read once, and again only where code changed.** What an agent answered about a piece of code is saved in the database (`studio_answers`) under a fingerprint of the exact request, the code in it included. The same code is never read twice; a changed file sends only its piece back to an agent. This holds for this app's code, the old app's, the comparison and the code checks. A gap analysis first looks for code that changed on either side, reads it again and checks again what rested on it.

## Evidence and synthesis

A big project has ten sources or more, so no single source reworks the map:

- **Evidence.** Adding or changing a source reads it into short claims (requirements, rules, pain points, goals, facts), each with where it came from (a clause, section or path) and the capability on the map it backs, or "not on the map yet". The code's evidence comes from Current state. A source whose text hasn't changed since it was read isn't read again.
- **Gap analysis.** What the code does goes on the map first, as built or partly built (`seed-map.ts`). The lead analyst then names the gaps worth closing, each resting on a goal, a finding or unfinished code; the four specialists (customer experience, policy and risk, the codebase analyst, synthetic users) critique them and the lead revises. **Each named gap is then checked against the code** (`verify.ts`): one agent picks the files that would do it from the complete list of what the code holds, another reads those files whole and answers built, partial, missing or **unsure**, judged against the vision goal the gap names, asking once for files it still needs. It follows each action the whole way: a form that sends fields the server refuses doesn't work, however finished both sides look. Built corrects the map, unsure goes no further (a gap the map already held stays there and is listed, but isn't proposed as work unless the person or the vision check turned the capability down), and only proven gaps are planned: the eight most valuable are broken into one or two epics with one to five stories each. The breakdowns run side by side, so each is told which gaps the others plan. **No known gap is dropped without a word** (`uncovered.ts`): in a run over the whole product, one call then matches every gap of medium impact or more on the map, and everything the old app does that this one lacks, to the work proposed, planned or turned down; what none of it closes becomes work of its own, with its checks. The answer has to account for every gap: one it skips becomes work anyway when its impact is high, and is otherwise listed on the run. **What screens send is compared with what the server accepts** (`requests.ts`), beside the panel: every request with a body is paired with its endpoint, and one that would be refused, or loses something the person typed, is a known gap too, since neither side's code shows it alone. **Dead ends are found by reading every screen** (`dead-ends.ts`): each request to an address the server doesn't have, and each "coming soon". One agent call looks at a few of them at a time, sets aside those that hold nobody up, and says in plain words what the person can't do. **An epic's summary is for the person deciding**: sentences about files, order, sizes or reviews move to its first story, for whoever builds it (`build-notes.ts`). Last, each change is scored for value from 1 to 5 and those under 3 are left out, listed with why, and work that another piece already does in full is said once (`value-gate.ts`). A single story planned in two epics stays in one of them, with the checks of both, and the other epic says what it waits for; one with a page or button of its own is never a repeat (`story-repeats.ts`). A gap the code check confirmed that holds back a goal of the vision always keeps a piece of work, whatever its score. Each agent call has its own time limit (six minutes) and one more try, the second with what was wrong with the first answer; a specialist who still doesn't answer is marked and the debate goes on. Every finished step is kept, so **Stop run** stops a run and **Resume** carries on from the last step it finished, also after a restart.
- **Decisions.** What the code already does goes straight on the map; everything else waits for a yes. An item you decided on is only ever proposed an edit. Each gap shows what is there today, what is missing, why it matters, its evidence and the debate behind it. A specialist's leftover concern is a note. The panel answers open questions itself and lists each answer on the gap as **Decided for you**. A question reaches the person only when it names what a wrong answer puts at risk (money, the law or a policy, access, a promise), and it comes with a recommended answer; `questions.ts` keeps that rule, whatever the prompts produce. A source asking for what the code doesn't do is a gap, never a conflict. Analysing one area again replaces what waits on its capabilities.
- **Break down** (on a heatmap tile with no epics, and in the capability's panel) runs the breakdown for one capability; with nothing under it yet, the result goes straight in.
- **Usage.** Every Studio agent call's tokens and cost go into CodeFactory's usage ledger as Product Studio, so the Usage page shows them as their own line; each run shows its own cost.

A drafted change signal waits under Decisions the same way.

**Is it really built?** "Built" is the one claim that hides work: a built capability gets no epics and no review. So once the vision exists, a batched call (`built-check.ts`) writes each built capability's target (what the vision asks of it, in one line), and the files that would do it are then read against that target, the same way gaps are checked (`verify.ts`). A gap analysis does this first, before the panel looks for gaps. One that falls short turns partly built, and its missing part waits in Decisions as work; one the files don't settle stays built and says so. A line on top of Decisions says how many are marked built from the code and how many fall short; opened, it shows a few at a time with the target, the check and where in the code, for **Built** or **Not yet**, and **Trust the check** for the rest. The person's word stands: a later run that calls a capability built again doesn't undo their "Not yet" or a check that found it short. A changed vision or new evidence checks it again.

## Which model

Studio's agent calls are of two kinds, each with its own choice in Studio settings and in Settings, Models & providers (`Settings.studioModels`, for every project):

| Kind | Steps | Auto |
|---|---|---|
| **Judgement** | the vision and its brainstorm, the map of what exists, the areas, the panel's map, coverage, the value gate, brainstorms and explanations | Claude's Sonnet when Claude is installed |
| **Reading and checking** | everything else: reading code and sources, checking each gap, the debate, the stories | the utility model |

`models.ts` lists the judgement steps. A choice that can't answer falls back to the utility model, so a run goes on; Studio settings show which models answered this month. A saved answer is reused only for the same choice, so changing a model asks again. Where this page says the utility model answers, a judgement step uses its own choice first.

## Running it for real

1. Start Code Factory with Studio on (above), and add the repository as a project if it isn't one yet.
2. Make sure an agent is installed and signed in (Settings, Agents): Studio runs through it (**Which model**, below).
3. **Target vision**: say what the project is, then brainstorm what you want it to become, answer the suggestions (some come from unfinished spots in your code) and **Draft the vision**. Reword the goals it calls too general, then save.
4. **What exists**: press **Read the code**. When modernising, give the old app's web address or code too; the comparison with it starts by itself when both are read.
5. **Gap analysis**: **Find the gaps**, or for a big repository **Find the areas** and analyse them one by one (step 4's reading isn't needed then).
6. **Decisions**: answer the top five, then the rest. **Backlog**: send what you accepted to the factory.

## Storage

**The map in the repository.** The accepted map (domains, capabilities with their target, state and the person's word on "built", epics, stories and decisions) is written to `.codefactory/studio/map/<domain>.json`, one file per domain, whenever it changes (`map-files.ts`). It goes where the code goes: commit it and the other machine reads it in, a pull request shows how it changed, and clearing Studio's data keeps it. What belongs to one machine (the factory item a story was handed as, an issue or Jira key, the specialists' reviews) stays local and is put back by id. A file that differs from what this machine last wrote or read, such as after a pull, is read in and wins. A domain or capability gets an id from its name the first time it goes on the map (`cap.valuation-site-visit`, `ids.ts`) and keeps it when renamed, so the map and the legacy inventory that points at it keep matching across machines; maps made before keep their earlier ids.

The decisions (sources, the old app's checklist, the map, changes to review, signals, brainstorms) are one record per project (`studio_docs`), written with a `studio.doc.updated` event only when they change, so they can be rebuilt from the event log. The working data that changes many times a minute and can be read again (runs and their debates, evidence, unit profiles, the current-state map) is one file per project in the data folder (`studio-work/<project>.json`); read sources' text is in `studio-sources/`. What agents answered about code is in `studio_answers`, dropped when unused for 90 days, on either clear and with the project. Studio keeps summaries and file references, never copies of the code, and only the latest five runs keep their full debate. Removing a project deletes both. Studio settings shows the size of each and has **Clear current-state map** and **Clear all Studio data**; files in the repository (the vision file, the map, the legacy inventory) stay, and the map is read back from them. Where a handed story got to is never stored: it's read from GitHub's synced issues and pull requests each time the view is read.
