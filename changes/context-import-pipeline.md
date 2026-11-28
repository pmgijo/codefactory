---
section: changed
---

- **Import from site is now a staged pipeline you can watch.** Instead of one agent that crawled, chose topics, wrote and checked itself, an import runs in stages, each done by its own agent and moved on by CodeFactory.
  - **Collect, Plan, Write, Check, To review.** One agent reads the site, another groups the pages into topics (so pages about the same thing become one document, or an update to one you already have), one agent per topic writes a draft from that topic's pages only, and a separate agent compares each draft with those pages: every rule and value traceable, nothing invented, no secrets or personal data.
  - **A failed check goes back to the writer once.** If it fails again, the draft still reaches you, marked as failed, with what the checker found.
  - **A live view of each import.** The stages are columns and every topic is a card on the stage it is in, with the agent that has it, what it is doing and what it cost. **Waiting on you** lists the drafts to review, failed checks and anything else only you can move on. Open it from **Imports** on the Context page.
  - **A budget and a limit on agents.** Choose how many agents work at once (up to 4) and what the import may spend. At the budget it stops and waits; raise it and resume, and it carries on from the same stage. An import also survives a restart.
  - **It refuses to start on a provider that can't run it**, with the reason: one that isn't signed in, is too old, or whose sessions don't get CodeFactory's tools.
  - **Page text stays out of your repository.** What an import reads is kept in CodeFactory's data folder until a checked draft reaches **To review**. Nothing reaches the library, or any other agent, before you approve it.
  - API: `POST /api/projects/:id/context/import` now answers with an `importId` instead of a `sessionId`; new `GET .../context/imports`, `GET .../context/imports/:importId` and `POST .../context/imports/:importId/stop`, `/resume` and `/retry`.
