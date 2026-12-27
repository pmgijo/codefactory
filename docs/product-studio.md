# Product Studio

Product Studio is the product loop in front of the factory. It is **off by default** and hidden: Code Factory looks and works exactly as without it until the server runs with

```sh
CODEFACTORY_PRODUCT_STUDIO=1 pnpm dev        # from a checkout
CODEFACTORY_PRODUCT_STUDIO=1 codefactory     # an install
```

When it's on, every project gets a **Product Studio** tab with its own sidebar:

1. **Vision.** Write a paragraph about what the product is for. The utility model drafts a vision statement and goals (each with the sentence it came from); you edit, reorder, merge or remove goals and approve. Each approval is a numbered version, and the latest one is the vision in force.
2. **Sources.** Files and folders in the project (policies, SOPs, docs) and pasted notes. **Run scan** reads the approved vision, the sources and an outline of the code, and proposes the backlog. **Scans** lists every scan with what it read and found.
3. **Backlog.** Domain › capability › epic › story. Each capability is marked built, partial or missing, with its gap's impact (high, medium, low) and what it holds back. Each epic links to its source (a goal, a source, or the code), and each story carries acceptance criteria. **Map** shows the domains and capabilities; **List** is where you review: filter by status, select several, accept or reject, and **Hand to Factory**.
4. **Settings.** How the studio is switched on and where its work goes.

## Hand-off

Handing over accepted stories raises one GitHub issue per story, labelled for the factory (`codefactory-factory` and its type label) with the acceptance criteria as a checklist. The factory takes labelled issues in as usual, so nothing in the factory changed. The story then follows the issue: **waiting** until a pull request links it, **PR open**, then **merged**. A capability whose stories have all merged shows as built (green) on the map. Hand-off needs a GitHub project; the factory builds the issues once the project runs in a factory mode.

## Storage

One record per project (`studio_docs`), written whole with a `studio.doc.updated` event after every change, so it can be rebuilt from the event log. Where a handed story got to is never stored: it's read from GitHub's synced issues and pull requests each time the view is read.
