---
section: added
---

- **Context library.** A project can keep reference documents for its agents (policies, architecture notes, domain rules) as Markdown files in `.codefactory/context/`, in folders up to two deep. Open it with **Context** in the project header.
  - **Agents get what matches their work.** Factory builders and reviewers get the summaries of the documents whose keywords appear in their issue, at most 12 and about 1,200 tokens however large the library is. Every agent can browse the rest with `list_context` and read a document in full with `get_context`.
  - **You can see why.** **Try a brief** shows which documents a pasted issue would be sent and the keywords that matched. No model decides it.
  - **Documents stay current.** Give a document `reviewEveryDays` and it is flagged once its review is overdue, on the page and to the agents that read it. The new **Context review** automation template checks due documents against their sources and proposes updates in a pull request.
  - **Import from a website.** **Import from site** starts an agent that reads a page and its child pages in its own browser and proposes one document per topic. Proposals wait under **To review**, in `.codefactory/context-drafts/`, where no agent reads them. Approve one, edited if you like, and it moves into the library; reject it and it is deleted. For a site behind a sign-in, sign in yourself in the session's browser.
  - **Only people change them.** Agents can read the library but not write to it, and a pull request that touches `.codefactory/` always needs a person.
  - API: `GET /api/projects/:id/context`, `.../context/doc`, `.../context/reviewed`, `.../context/preview` and `.../context/plan`.
