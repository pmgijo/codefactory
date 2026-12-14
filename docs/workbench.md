# Workbench

Everything an agent touches sits next to its chat. Open the right panel with **Ctrl/Cmd+\\** and switch tabs with **Alt+1** to **Alt+7**. The session's header shows how full its context window is; pressing it opens the **Context** tab.

| Tab | Shortcut | What's there |
|---|---|---|
| Changes | Alt+1 | Session, uncommitted and per-turn diffs, comparison with a fork or its source, file restore, commit and push |
| Context | Alt+2 | How full the context window is (with **Compact now**), the project's context documents a brief for this task would carry and why each matched, and what else is loaded: memory, skills, subagents, MCP servers and hooks |
| Files | Alt+3 | The worktree's file tree and a file viewer |
| Browser | Alt+4 | The session's browser, shared with the agent |
| Terminal | Alt+5 | Terminals in the worktree |
| Pull request | Alt+6 | The linked issue and pull request (see [GitHub](github.md)) |
| Details | Alt+7 | Status, purpose, work key, who started it, what it was forked or handed off from, provider, autonomy, branch, worktree, scope, read-aloud mute, and the context window |

## The transcript

- Streaming Markdown with syntax-highlighted code.
- Tool calls are grouped into collapsible **work blocks** ("Ran 2 commands and called 1 tool") with live command output.
- **Plans and todos**, **subagents**, **approvals** and **questions** get their own cards. Approvals and questions are answered right in the card (or from the inbox).
- **Subagents** run as child threads. Their card shows live status and, once the subagent finishes, what it cost and the tokens, tool calls and time it used (e.g. `≈ $0.42 · 48.2k tokens · 23 tool calls · 1m 12s`) when the provider reports them. Hover the figures for the cost per model, split into input, output, cache reads and cache writes. The cost is priced like the session's: `≈` marks an estimate from list prices, and with a subscription login it is the API-equivalent cost. It is part of the turn's cost, not added on top. Click the card to open the child thread in a side panel. Approvals raised inside a subagent surface in the parent and in the inbox.
- Each turn's footer shows how long it worked and, where available, its cost and tokens. The session header shows the running total.

## The composer

- Text, pasted images and file attachments.
- `@` to mention files, `/` for commands and skills.
- Pickers for **provider**, **model** and **reasoning effort**, plus the session's **Permissions** (Read-only, Supervised, Auto or Full; see [Security](security.md#permissions)). Model and effort can be changed mid-session; they apply from the next turn. Permissions can be changed too: the level is saved on the session and applies from the next tool call on Claude Code, OpenCode, Cursor and Gemini CLI, and from the next turn on Codex (the composer tells you which).
- **Plan** (agent sessions, on providers with a plan mode: Claude Code, Cursor and Gemini CLI today): the agent explores and proposes a plan before it changes anything. Turn it on in the composer, in a new session before its first message or any time after. The plan arrives as a card: **Approve plan** and the agent implements it with the session's permissions, or **Keep planning** with a note on what to change. While it plans, edits and writing commands are refused (see [Security](security.md#plan-mode)). On Codex and OpenCode, Plan is disabled, and hovering, focusing or tapping it says why. In a new session, Plan you turned on stays chosen while you try such a provider (struck through, since it is off there) and is on again when you switch back to one that can plan.
- **Your own models in the picker:** star models to pin them to Favourites, hide the ones you never use, and add **custom model ids** a provider doesn't list yet (Settings › Models & providers › Custom models). A custom id is marked *Custom*, gets the effort levels of the provider's default model, and is sent to the provider unchanged; if the provider doesn't know it, the turn fails with the provider's error.
- **While a turn runs:** Enter **queues** your message for when it ends. With providers that support it, you can **steer** instead, injecting the message into the running turn.
- **Stop** the running turn with **Ctrl/Cmd+.**.
- The **microphone** button dictates (see [Voice and images](voice-and-images.md)).

### Follow-up chips

When a turn completes, two to four suggested next prompts appear as chips above the composer. The agent proposes them with `suggest_followups` as its last action; if it didn't, the [utility model](#the-utility-model) suggests some from the final message and the turn's changes. A click fills the composer so you can edit before sending; **Settings → General** can make a click send straight away, or turn chips off.

![Follow-up chips after a turn, next to the per-turn diff](images/session.png)

## Diffs and checkpoints

At the end of every turn the runner snapshots the worktree into a hidden ref, `refs/codefactory/checkpoints/<session>/<n>`. It uses a temporary index, so your branch, your index and your working copy are never touched. That gives you:

- **All changes:** everything the session changed since it started.
- **Uncommitted:** what's not committed yet.
- **Per turn:** exactly what one turn changed.
- **Restore:** put files (one, or all of them) back to the session's starting point or to the state before a turn.
- **Compare with:** how this session's code differs from a related session's (see below).

The **git bar** at the top shows the branch, ahead/behind and the uncommitted count, with **Commit** and **Push**. In a GitHub project it also has **Open PR**, which asks the agent to open a pull request for the session's work (sent now, or queued behind a running turn). Once the session has an open PR, the button becomes **PR #N** and opens the Issue / PR tab. A successful push offers the same next step in its notification. **Open PR** is shown for sessions you started on their own branch; read-only and archived sessions don't get it, and sessions a PM, automation or the factory started open their own pull requests.

### Compare with another session

Forked a session, or handed it off, to try a second approach? Compare the two without leaving CodeFactory. Open the Diff panel's view menu (the button that says **All changes**). Under **Compare with** it lists:

- the session this one was forked or handed off from (**source**);
- the sessions forked or handed off from this one (**fork**, **hand-off**);
- the other forks and hand-offs of its source (**sibling**).

Pick one. `−` lines are the other session's code as of its last turn, `+` lines this session's files as they are now, uncommitted changes included. A legend under the toolbar names both sides and links to the other session. "Same code as …" means nothing differs. The comparison is read-only: it has no **Restore** and no line comments. Pick **All changes** to go back.

The other session's code comes from its latest turn checkpoint, so it still works after that session is archived. Only sessions of the same project that run on the same runner can be compared.

### Comment on lines

Review the agent's changes line by line and send your notes back in one go:

1. **Hover a line** in the Diff panel and click the **+** by its line number. To comment on several lines, drag the **+** over them, or pick them by their line numbers first (Shift+click extends the range) and then click **+**.
2. **Write the comment** in the box that opens under the lines, then click **Comment** (or press **Ctrl/Cmd+Enter**). **Esc** cancels. Saved comments stay under their lines with **Edit** and **Delete**.
3. **Collect as many as you like**, across files. The bar under the toolbar counts them. They stay while you switch to another panel tab or session, and only go when you send or discard them. A comment shows in the diff view you wrote it in (all changes, uncommitted or one turn); the count covers every view.
4. **Send to agent** turns them into one message: for each comment, the file, the side and lines ("new lines 37–39" in the changed file, "old line 12" in the file before the change), the quoted diff lines and your text. It's sent right away, or queued behind the running turn like any message (you can still edit it in the queue). While it's on its way, the comments in it read **Sending…** and can't be changed, even if you leave the panel; comments you start meanwhile stay for your next review. **Discard** throws the drafts away.

Drafts are kept in the app's memory, like the composer's draft, so reloading the page clears them.

## Fork a session

Want to try a second approach without losing the first? Open the session's **⋯** menu and choose **Fork session**, or use **Fork this session** in the command palette (**Ctrl/Cmd+K**). CodeFactory starts a new session in the same project:

- **Same conversation.** The agent continues from where the original left off, through the provider's own fork. It remembers everything said so far.
- **Same code.** The new session gets its own worktree on a new branch, created from the original's branch. The original's files at the end of its last turn are copied in, including changes it hadn't committed yet, before setup runs. The conversation and the code are taken at the same moment, even right after a turn ends.
- **Always in its own worktree.** If the worktree can't be made, the fork shows as failed. Your next message to it tries again, and the agent never runs in the project folder itself.
- **Same agent.** It keeps the provider, model, effort, permissions and linked issue. Its pull request targets the same base branch. If the original is still planning, the fork keeps planning too, and implements once you approve its own plan.
- **Original unchanged.** Nothing about the original session changes. Both can carry on side by side.

The fork's header shows **Fork of …** with a link back, and **Details** shows where it was forked from. To see how the two approaches differ, use **Compare with** in either session's Diff panel ([above](#compare-with-another-session)). Fork is offered when the provider supports it (Claude and Codex do). It's available once the session has had a turn and while no turn is running; while a turn runs, the menu says why it's disabled. A fork needs its own worktree, so in a project whose folder isn't a git repository the menu lists Fork disabled with "The project folder isn't a git repository", and **Fork from here** isn't shown.

### Fork from an earlier turn

Did the agent go the wrong way a few turns ago? Hover the line under that turn's last message (where it says how long the turn took) and choose **Fork from here**. On a touch screen it's always shown. The new session is like any fork, except that:

- **The conversation ends with that turn.** The agent remembers everything up to and including it, and none of the turns after it.
- **The code is as it was right after that turn**, uncommitted changes included, in a new worktree and branch.

The original session is unchanged. The fork's empty transcript and **Details** say which turn it was forked from. You can fork from turns that ran in this version of CodeFactory or later; for older turns, only the latest one offers it, and forking from it is the same as **Fork session**. If the agent's own record of the conversation changed since that turn (it was replaced or deleted), CodeFactory says it can't fork from there and creates nothing, rather than copying the whole conversation.

## Hand a session off

Hit a usage limit, want a second opinion, or want another model's strengths? Hand the work to another provider (or to a fresh conversation on the same one) without losing the code. Open the session's **⋯** menu and choose **Hand off…**, or use **Hand off this session…** in the command palette (**Ctrl/Cmd+K**). In the session's model picker, the other providers' tiles do the same: hover one and it says **Continue in a new … session**.

In the dialog, pick the provider, model and effort, and optionally say what the new session should do next ("Review the approach before changing anything"). Then choose **Continue in new … session**. CodeFactory starts a new session in the same project:

- **Same code.** Like a fork: its own worktree on a new branch from the original's branch, with the original's files at the end of its last turn copied in, uncommitted changes included.
- **A brief instead of the conversation.** The conversation can't move between providers, so the new session's first message is a brief CodeFactory writes from the original's transcript. It holds the task, the requests you made along the way, where the work got to, the result the agent recorded, its open todos, why its last turn stopped if it failed, the files it edited and your note. "Where the work got to" is a short summary by the utility model; with no utility model (or **Handoff summaries** off in **Settings → Models & providers → Utility model**), it quotes the agent's last reply. The brief shows in the transcript as a message from CodeFactory, and the agent starts on it straight away.
- **Nothing lost if it can't start.** If the new session fails to start (its worktree can't be made, or the provider won't start, say because its sign-in lapsed), fix the cause and send it a message. The brief still goes first, with your message after it.
- **Same work.** It keeps the permissions, plan mode, work key and linked issue. Its pull request is a new one that targets the same base branch.
- **Original unchanged.** Nothing about the original session changes.

The new session's header shows **Handed off from …** with a link back, and **Details** shows where it came from. **Compare with** in the Diff panel shows how its code differs from the original's. Hand off works on every provider and needs no fork support. It's available once the session has done some work, and while no turn is running and nothing waits on you: a session that failed or was stopped (after a usage limit, say) can be handed off. CodeFactory won't hand off to a provider that can't keep the session's permissions: read-only needs a provider that enforces it, and a session that's still planning needs one with plan mode. Like a fork, it needs a worktree, so it's disabled in a project whose folder isn't a git repository.

## Spec first

Turn on **Spec** among New session's options (beside **Plan**) and the agent writes a spec before it changes any code: a short, structured description of what it will build, and numbered **acceptance criteria**, each a testable statement of done. It hands them in with `submit_spec` and stops.

The **Spec** card above the composer shows them for your approval: the spec as formatted text and the criteria as a numbered list, marked **Ready for your approval**.

- **Edit** changes the text, and edits, adds or removes criteria. Nothing is sent until you decide.
- **Approve and build** (or **Approve with edits and build**) sends the agent your version, which it builds to.
- **Request changes** sends your note; the agent revises the spec and hands it in again.

Until the spec is approved, the session's `create_pull_request` is refused. Once approved, the card folds to one line (**View** opens it), and the review checks the pull request against every acceptance criterion. Spec first is off at Read-only.

Without **Spec**, an agent in a session you started can still hand in a spec when it wants your approval before building: it uses `submit_spec` instead of writing the spec in chat, and you get the same card with the same buttons. Sessions the Assistants, Chief, automations or the factory start can't, since nobody is there to approve.

## Review with another agent

Want a second opinion before you merge? Have another agent review a session's changes, read-only and usually on another provider, the way the software factory reviews its own work. Open the session's **⋯** menu and choose **Review with another agent…**, use **Review this session with another agent…** in the command palette (**Ctrl/Cmd+K**), or click **Review with another agent** under the pull request in the **GitHub** panel.

In the dialog, pick the reviewer's provider, model and effort (it starts on another provider that is signed in, when there is one), and optionally say what it should focus on ("The migration and its rollback"). Then choose **Start review on …**. CodeFactory starts a new session in the same project:

- **The session's own folder.** The reviewer works in the session's worktree, on its branch, with its files as they are, uncommitted changes included. No second copy of the code is made, which matters in a large repository.
- **The session waits.** While its review runs, the session takes no turn. A message you send it is queued and goes out when the review ends, or at once when you cancel the review.
- **Read-only.** The reviewer can read files and run checks (tests, lint, type-check), but can't edit, commit, push or open a pull request. Only providers that enforce read-only can review.
- **A review brief.** Its first message, from CodeFactory, names the session, its branch and base branch, the linked issue and pull request, the task and your requests along the way, what the agent says it did (as claims to check), the files it edited and your focus. It tells the reviewer how to read the whole change and what to report.
- **A verdict.** The reviewer ends with **Approve** or **Request changes**, then its findings, most severe first, each with the file and line, a case where it fails and whether it blocks the merge, and what it checked.
- **Original unchanged.** The review changes nothing in the reviewed session or its files. To act on the findings, send them to it as a message.

The review's header shows **Review of …** with a link back, and **Details** shows where it came from. Reviews aren't listed under **Compare with** in the Diff panel, since they have no code of their own. Review is available once the session has done some work, and while no turn is running and nothing waits on you. It's disabled in a project whose folder isn't a git repository. A review session can't itself be reviewed, and a session gets one review at a time. Archive the review when you're done; the session's worktree stays.

### Reviews that start by themselves

In an Assisted project, when a session you start opens a pull request, CodeFactory has another agent review it, with no click from you. Gates come first: if the project has pull request gates (checks with `"stage": "pr"`), they run on the pull request's head and the review starts once they have passed, or once you have allowed what the diff rules found. When something fails, the failure goes back to the session and the review waits for the head that passes. When the session's **Checks** switch is off, the review starts at once.

- **It starts on another provider** that is signed in and can run read-only, else on the session's own, as the dialog's default does. If the project sets a **Strong** model under **Settings > General > Models per step**, the review runs on it when that provider can review now. Your session keeps the model you picked and is never switched; only this review follows the tier.
- **One review per pull request.** If the head moves while it runs, that review is marked stale and a new one starts on the new head. Once a review has finished, later heads aren't reviewed again by themselves; use **Review with another agent** for those.
- **The session waits** while it runs. The session view says **Review running: your message is queued** and offers **Cancel review**, which stops it and sends what you queued at once.
- **Its cost** shows beside the session's own, as **+ review ≈ $0.40**. A review is a session of its own, so it is never added into the session's figure.
- **Switch it off** per project under **Settings > General > Reviews of pull requests**. Manual projects start with it off. Sessions the factory started are reviewed by the factory, and Read-only sessions aren't reviewed.

### The gates and review rail

A session that can change code shows where its work stands, under its header and at the top of the GitHub panel: **Implement**, **Gates**, **Review** and **Merge**, with **Clarify** first for a session that started from an issue. It is the same picture the Factory view draws for an item, so one rail reads the same in every mode.

- **Clarify** shows only for a session started from a GitHub issue in an Assisted or Manual project, where the agent is told to ask you what the issue left unsaid before it builds a feature. It reads the session's question cards and file edits, never what the agent wrote: working until the agent asks or changes code, **waiting on you** while its question is open, **passed** once you (or the project manager) answered, **passed on an assumption** when it went on building with the question still open, and **skipped** when it changed code without asking (a bug fix or a mechanical change may rightly skip it) or the question was withdrawn. Click its mark to see what was recorded. A session started from a chat message has no Clarify step: you are already talking to it.
- **Gates** shows the project's pull request gates on the commit the pull request is at: running, passed, or failed, with the reason in a line beneath it. While the pull request has none yet it shows the last turn's run of the session's checks. Click its mark to see each gate and how it ended.
- **"Its commits have to be pushed"** is what Gates says while the session's worktree is ahead of the pull request: CodeFactory never moves a worktree, so the gates wait for the push, and nothing asks an agent to do it.
- **Off, never missing.** With the session's **Checks** switch off the Gates step reads **Off** from the start, and a project with no gates reads **Skipped**: the rail never suggests work was checked when it wasn't.
- **Review** is the reviewer's step while a review runs in the session's folder, and reads **Skipped** where the project's default review is off and none was asked for.
- **Merge** is yours: it says "Waiting for you to merge" once the gates passed and the review ended, and the pull request panel's merge refuses red or unfinished gates (below).

The Assistant, Chief and Read-only sessions carry no work and show no rail.

### Merging while the gates are red

A merge you make in CodeFactory (the pull request panel's **Squash and merge**, or **Merge** on an inbox item) is checked against the pull request's gates first:

- **Gates are red**: a `pr` gate of the head's own fails, or a diff-rule finding isn't allowed. Gates that also fail on the default branch don't count.
- **Gates haven't finished**: they wait for a turn to end or for commits to be pushed, or one is still running.

Either way the merge is refused and a dialog says what stands in the way. **Merge anyway** asks for a reason and goes ahead; the reason is recorded on the pull request's gates for that commit only. An allowance given while the gates were unfinished doesn't cover a commit that then fails. Gates that are off (the session's **Checks** switch is off, a Read-only session, no gates defined) or passed refuse nothing, and neither does a pull request no session worked on. The factory's own merge isn't asked: it holds a pull request to its own gates. A merge made on GitHub itself isn't checked either.

## Share a session

Want to show how an agent solved something in an issue, a pull request or a write-up, or keep a record outside CodeFactory? Open the session's **⋯** menu (in the thread header, or on its row in the project switcher) and choose **Copy as Markdown** to put the whole transcript on the clipboard, or **Download as Markdown** to save it as `<title>-<date>.md`. It works for every session, including the project manager, the orchestrator, archived sessions and one that's still working (you get what it has done so far).

The Markdown holds:

- **A summary at the top:** project, provider, model and effort, branch, the linked issue and pull request, when it started, its status, the result the agent recorded, and its cost and tokens, labelled as in the app (`≈` for an estimate from list prices, "API-equivalent" with a subscription login).
- **Every turn in order,** with its time and cost: your messages (and messages from a project manager, the orchestrator, the software factory, an automation or CodeFactory, each under who sent it), the agent's replies, plans, todo lists, questions and their answers, approvals and who decided them, notices and errors. Attachments are named, not included.
- **One line per tool call:** the command it ran (with its exit code when it failed), the files it edited (with lines added and removed), read or searched, the pages it fetched, the MCP tools and browser actions it used. Paths are relative to the worktree.
- **Subagents** with their task, result and cost, and their own thread folded into a collapsible block (GitHub shows it as a "details" toggle).

It leaves out the agent's reasoning, tool output and diffs, so it stays readable. The pull request has the diffs.

**Secrets are redacted** (the menu says so under both items). Anything in the messages, commands and approvals that looks like a secret reads `[redacted]`, and the summary says how many values were hidden ("3 values redacted"). That covers:

- **Known token formats:** GitHub (`ghp_`, `gho_`, `github_pat_` and the rest), OpenAI and Anthropic (`sk-`, `sk-ant-`), Stripe, Slack (`xox…`), GitLab, npm, AWS access keys, Google API keys, Hugging Face, JSON Web Tokens, and CodeFactory's own MCP and remote-access tokens.
- **Bearer tokens and credentials:** `Authorization` headers, `Bearer …`, passwords in URLs (`https://user:password@host`) and private key blocks.
- **Values of secret-named settings:** `GITHUB_TOKEN=…`, `DB_PASSWORD=…`, `PGPASSWORD=…`, `MYSQL_PWD=…`, `"api_key": "…"`, `--token …`, `--db-password=…`. References such as `$GITHUB_TOKEN` or `${{ secrets.X }}` stay as they are.
- **Your install token,** wherever it appears.

Ordinary words, file paths and hashes such as commit SHAs are left alone. Redaction goes by pattern, so it can't catch everything (a password typed with no name next to it, say). Skim the file before posting it somewhere public all the same: the agent's messages and commands are otherwise included as written.

## Files

A tree of the worktree with a syntax-highlighted viewer. Binary files are detected and skipped.

## Terminal

Terminals are real PTYs (node-pty) owned by the **runner**, so they survive a server restart and keep their scrollback. Each session has a terminal in its worktree, and you can open more. **Ctrl/Cmd+J** toggles a bottom terminal drawer.

The shell is PowerShell on Windows and your `$SHELL` elsewhere. Set `CODEFACTORY_SHELL` to use another (for example `pwsh.exe` or `C:\Program Files\Git\bin\bash.exe`).

![A terminal in the session's worktree](images/terminal.png)

## Archiving and worktree cleanup

**Archive** stops the session, hides it from the project switcher and removes its worktree. It's in the session menu in the project switcher (right-click the row, use the **⋯** button that shows on hover, or press **Shift+F10** or the menu key) and in the **⋯** menu of the thread header. The same menu opens, renames, copies a link to, copies or downloads as Markdown ([Share a session](#share-a-session)), and stops the session. The toast offers **Undo**. If the worktree has uncommitted changes it is kept, and the toast also offers **Remove anyway** (it then says the changes were discarded). If something still has a file in the worktree open (a terminal, a dev server, an editor), nothing is deleted and the toast offers **Try again**; CodeFactory also retries on its own every hour. Archiving a project (**Archive project** in the project's menu in the project switcher) cleans up the worktrees of its sessions in the same way, keeping any with uncommitted changes.

**After a merge**, the session offers it then and there: once its pull request is merged (in CodeFactory or on GitHub), a card above the composer asks **Clean up this session's worktree?** **Remove worktree** archives the session as above, keeping a worktree with uncommitted changes; **Keep it** hides the offer for that session in this browser.

Archived sessions live on the project home: an expanded project in the project switcher ends with an **N archived** row that opens the project's sessions on the **Archived** filter, where each one has **Unarchive**. The command palette (**Ctrl K**) still finds archived sessions and labels them **Archived**.

CodeFactory also removes worktrees on its own once a session has been inactive for 7 days, unless its pull request is still open or the worktree has uncommitted changes. Change the number of days, or switch this off, in **Settings → General → Worktrees**.

Nothing is lost unless you choose **Remove anyway**: the branch and the turn checkpoints stay (the checkpoints also hold what each of the agent's turns left uncommitted). A removed worktree is moved into `~/.codefactory/wt/.trash` and deleted in the background, so archiving is instant even with a large `node_modules`. A cleaned-up worktree shows a dashed worktree chip in the header. When you message the session again, CodeFactory recreates the worktree at the same path from its branch, runs your setup commands and carries on. Messaging an archived session also unarchives it.

## Browser

The runner launches one Chromium (your installed **Edge** or **Chrome**; Edge first on Windows, Chrome first elsewhere) and gives every session its own browser context, so cookies, storage and tabs never cross sessions.

- **You see the page** live in the Browser tab, edge to edge. The page is laid out at the panel's own size and pixel density, so it is sharp and re-flows as you resize the panel (pick a fixed device size under **⋯ > Viewport** instead if you want one). Clicks, typing and scrolling always go straight to the page, even while an agent is using it; an **Agent is acting** chip shows when it is. Tabs, back, forward, reload and the address bar work as you'd expect.
- **Several viewers** (say, your desktop and your phone) share one page size: the one you used or focused last decides it, and the others fit the page inside their panel.
- **Agents drive the same tabs** with CodeFactory's browser tools:

| Tool | Does |
|---|---|
| `browser_navigate` | Open a URL (starts the browser on first use) |
| `browser_snapshot` | An accessibility snapshot with element refs |
| `browser_click`, `browser_type`, `browser_press` | Act on a ref, or press a key or chord. Without a ref, `browser_type` types into whatever has focus |
| `browser_mouse` | Click, hover, drag or scroll at a point, for canvases, maps, drag handles, sliders and hover menus that have no useful ref. Points are the page's CSS pixels from the top-left corner of the visible area: the pixels of a viewport `browser_screenshot`, not of a `fullPage` or element (`ref`) one. Points outside the visible area are refused |
| `browser_select` | Choose options of a `<select>` menu by its label or value (several on a multiple select), with the page's usual change events. A native menu opens in a popup no click or screenshot can reach |
| `browser_upload` | Upload files: set them on a file input, or click an upload button or drop zone and answer the file chooser it opens. Files must be in the session's working folder, the temp folder or its own artifacts (on a sandboxed runner, its working folder); secrets files (`.env`, keys, credentials) are refused |
| `browser_dialog` | Answer the page's alert, confirm or prompt (OK or Cancel, and the prompt's text) |
| `browser_screenshot` | Viewport, full page or one element; `share: true` posts it to the chat |
| `browser_logs` | Console and network entries |
| `browser_wait` | For a selector, text or network idle |
| `browser_evaluate` | Run a small JavaScript expression (5 s timeout, size-capped result) |
| `browser_open_dev_server` | Open `localhost:<port>`, or the only running dev server |

- **Dialogs wait for an answer.** When the page opens an `alert`, `confirm` or `prompt` (a "Delete this item?"), the page pauses and the panel shows the dialog over it with **OK** and **Cancel** (and a text field for a prompt). You or the agent can answer it; the panel says who did. A dialog nobody answers is dismissed after 2 minutes, so a page never waits forever. When you or an agent navigate away with the address bar or the browser tools, a page's "Leave site?" is accepted on its own.
- **Dev servers** running on your machine are discovered, so you and the agents can open them in one click.
- Screenshots can be shared to the chat (`share_to_chat`) or attached to a PR or issue as [evidence](github.md#evidence).
- `chrome://`, `edge://`, `devtools://` and `javascript:` URLs are refused.

![The browser panel filling the right side, with the page laid out at the panel's size](images/browser-panel.png)

## Command palette and shortcuts

**Ctrl/Cmd+K** opens the command palette: jump to any project, session or page, or run a command. **Shift+?** lists every shortcut.

| Shortcut | Action |
|---|---|
| Ctrl/Cmd+K | Command palette |
| Shift+? | Keyboard shortcuts |
| Ctrl/Cmd+Shift+L | Toggle light / dark |
| Ctrl/Cmd+, | Settings |
| Alt+O / Alt+I | Go to the orchestrator / inbox |
| Ctrl/Cmd+B | Open the project switcher |
| Alt+N | Next session that needs you |
| Ctrl/Cmd+\\ | Toggle the right panel |
| Ctrl/Cmd+J | Toggle the terminal drawer |
| Alt+1 ... Alt+7 | Right-panel tabs |
| / | Focus the composer |
| Enter / Shift+Enter | Send (queue while running) / new line |
| Ctrl/Cmd+. | Stop the running turn |
| Ctrl/Cmd+Shift+M | Start / stop dictation |

## Search transcripts

Find what was asked, answered or run in any session, archived ones included.

- **In the command palette.** Type at least 3 characters in **Ctrl/Cmd+K** and a **Transcripts** group appears under the matching sessions, with the five newest matches. Each shows the session and its project, a PM or Orchestrator badge for those sessions, **Archived** when it is, the matching text highlighted and how long ago it was said.
- **Search all transcripts**, at the end of that group, opens the **Search transcripts** page (`/search`; also **Search transcripts** in the palette) with every match, newest first, 50 at a time with **Load more**. Narrow it to one project or one role (Agents, PMs, Orchestrator), or turn off **Archived sessions** to leave those out. The query and filters are part of the address (`/search?q=…&project=…&role=…&archived=false`), so a search can be bookmarked.
- **What's searched.** Prompts, replies and plans, commands, file paths read or edited, search and web queries, subagent tasks and results, questions, approvals, notices and errors; not reasoning, tool output or diffs. Every word you type must appear, in any order, ignoring case and accents, and inside longer words and paths too (`cart` finds `src/cart.ts`).
- **Opening a match** opens its session at that item instead of the end: it scrolls there, opens its work block if it was folded, and highlights it briefly. A match inside a subagent's thread opens that thread in the right panel, at the item.

## The utility model

Small side jobs use one cheap model so they never need a separate API key: follow-up suggestions, read-aloud summaries, session titles and short summaries in notices. It runs as a one-shot, tool-less call through an installed provider (a small Claude model by default, or a small Codex model when only Codex is set up). When only OpenCode is set up, or you pick OpenCode without a model, CodeFactory uses the cheapest model OpenCode lists from the same provider as its default model, by listed price (for example Haiku when the default is an Anthropic model), never another provider's model. If OpenCode lists no prices, its default model is used. Pick the model and switch each job off in **Settings → Models & providers → Utility model**; whether read-aloud uses a TL;DR is chosen in **Settings → Voice → What to read**. When a job fails, the reason is written to the server log.
