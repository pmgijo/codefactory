<div align="center">

# CodeFactory

**One home for all your coding agents.** Start with a single agent helping you code. Run several at once, across agents and projects. When you're ready, turn your backlog over to the Automated Workflow, or let a dark factory find the work and do it on its own.

[![Website](https://img.shields.io/badge/website-codefactory.app-e8a33d)](https://www.codefactory.app)
[![npm](https://img.shields.io/npm/v/codefactory?color=e8a33d&label=npm)](https://www.npmjs.com/package/codefactory)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node 24.5+](https://img.shields.io/badge/node-%3E%3D24.5-339933)
![Windows, macOS, Linux](https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-555)

</div>

![A CodeFactory agent session: the conversation and an approval on the left, the changes the agent made on the right](docs/images/session.png)

```sh
npx codefactory
```

That's it. CodeFactory opens in your browser and uses the coding agents you already have installed and signed in: **Claude Code**, **GitHub Copilot** and **Cline**. There's no account to create, no license key, no cloud service and no tracking. Everything stays on your computer.

---

## Contents

- [What is CodeFactory?](#what-is-codefactory)
- [It grows with you: four modes](#it-grows-with-you-four-modes)
- [Works with the agents you already use](#works-with-the-agents-you-already-use)
- [Everything you need in one place](#everything-you-need-in-one-place)
- [Fits into your company's tools](#fits-into-your-companys-tools)
- [Safe by default](#safe-by-default)
- [Get started](#get-started)
- [FAQ](#faq)
- [Documentation](#documentation)
- [Contributing](#contributing) · [License](#license)

## What is CodeFactory?

Coding agents are powerful, but they live in separate terminal windows. It's hard to keep track of what each one is doing, what it changed and what it cost, and harder still to run several of them at once without them tripping over each other.

CodeFactory is the workspace around your agents. It gives every agent its own safe copy of your code and shows you what it's doing as it works. It collects every question, approval, spec and finished pull request in one inbox. And it grows with you, from one agent to a factory that works through your issues while you do something else.

## It grows with you: four modes

Each project has a mode, and you can move it up whenever you're ready: **Manual**, **Assisted**, **Automated Workflow** and **Dark factory**. Every mode keeps everything visible, so you always know what your agents did and why.

### Manual: one agent at a time

Open a project and start a session. You chat with an agent and watch it work. Its changes appear turn by turn, and you can see every file it touched.

- **Your code is never at risk.** Each session works in its own copy of the project on its own branch, so your own checkout is never touched. Git-ignored local files you list, such as `.env.local`, are copied in for you.
- **Undo anything.** Every turn is saved, so you can roll files back to any earlier point.
- **Everything at hand.** The changes, the files, a terminal and a built-in browser sit next to the chat. The agent can open your app in the browser, click around and send you screenshots.
- **Plan first if you like.** The agent writes a spec, and the **Spec card** lets you review and approve it before any code changes.
- **Keep going until checks pass.** List your project's checks (tests, lint, build), and a session runs them after each turn and keeps fixing until they pass.

### Assisted: many agents, with help

Run as many sessions as you like, side by side, on different agents and projects. Put Claude Code on one task and GitHub Copilot on another, or ask a second agent to review the first one's work.

- **Home** shows what's going on across every project: what needs you, what's working now, and each project's state.
- **Chief**, beside Home, is the one you talk to about all your projects at once ("what's going on?", "start a session to fix the login bug").
- **An Assistant for each project** sorts incoming issues, starts sessions, keeps an eye on them and comes to you when it's unsure.
- **One inbox** for everything that needs you: questions, approvals, specs, pull requests ready for review, failed runs and budget alerts.
- **No duplicate work.** If you start something that's already running, CodeFactory asks whether to wait, skip, join or start anyway.
- **Hand off between agents.** When one agent hits its usage limit, carry on in another with the same code and a summary of the work so far.

![Home: what needs you, what's working, your projects, and Chief beside them](docs/images/home.png)

### Automated Workflow: issues become pull requests

Switch a project to the Automated Workflow, and the issues you file (on GitHub, or Jira tasks labelled for it) become pull requests. A team of agents takes each one from there:

- **Bugs** are reproduced with a failing test, fixed and reviewed.
- **Features** start with a short interview about what the issue left unsaid, then a spec you approve, then are built to it with tests and reviewed.
- **Docs changes** are written and checked.

Every item moves through **gates** you can follow on a rail: each step's checks must pass before the next one starts. Every pull request comes with its test results, how each acceptance criterion is met, and screenshots when the look of the app changed. A second agent, usually on a different provider, reviews the work before it reaches you. You merge it, or switch on auto-merge. Only issues from people you trust are picked up.

### Dark factory: it finds the work too

A dark factory doesn't wait for you to file issues. You write down your vision for the app, and a scout regularly reviews the app against it. It files issues for what's missing or broken, and the factory builds them. You set the direction and the limits, then step away.

- **Watch it work.** The Factory view shows every item as a card as it moves from intake to merge, with what needs you on top and the Assistant beside it.
- **Stay in control.** Set how many agents run at once and a daily budget. Mark the areas agents must never touch. The factory pauses itself after repeated failures, and the kill switch stops everything.
- **It learns.** Before it starts, CodeFactory reads your project's manifests and configs as its ground truth. Reviewers note the rules of your codebase, so later agents get them right the first time.

![The Factory view: what needs you, the pipeline from intake to merged, and the Assistant](docs/images/factory-view.png)

Start on a test repository, with a budget set. Read [The Automated Workflow and the dark factory](docs/software-factory.md) before you start.

## Works with the agents you already use

CodeFactory runs the coding agents you already have, with the logins you already have, including your subscriptions. You don't need API keys.

| Agent | What you need |
|---|---|
| [Claude Code](https://docs.claude.com/en/docs/claude-code) | `claude`, signed in with a Claude subscription or an API key |
| [GitHub Copilot](https://github.com/features/copilot) | The Copilot CLI (`npm install -g @github/copilot`), signed in with `copilot login` |
| [Cline](https://cline.bot) | The Cline CLI (`npm install -g cline`), signed in with `cline auth` |

Mix and match freely. Each session picks its own agent and model, and the factory can build with one agent and review with another. You need at least one of them. The setup screen tells you which are ready and how to fix the rest.

## Everything you need in one place

- **Every change, visible.** See exactly what each turn changed, comment on lines and send your comments back to the agent, then commit and push from CodeFactory.
- **GitHub, built in.** Start a session from any issue. Agents open pull requests that link the issue and include their evidence: screenshots and test output. Review and merge without leaving CodeFactory; merging waits until the pull request's gates are green.
- **A context library.** Keep reference documents for your agents (policies, architecture notes, domain rules) in each project, or import them from a website. Sessions get the documents that matter to their work.
- **Automations.** Switch on background jobs per project, like a security audit, dependency updates, a UI review, issue triage, or fixing the issues your security tools report. They run on a schedule or when something happens. Write your own in a few lines of Markdown. Everything is off until you turn it on.
- **Know what it costs.** A usage report shows tokens and cost across agents, models and projects, with daily charts, budgets and alerts. Subscription logins show what the same work would cost on the API.
- **Your agents' setup, in one editor.** Edit memory files (`CLAUDE.md`, `AGENTS.md`), skills, subagents, MCP servers and hooks. Changes go into the agent's own files, so they work in the terminal too.
- **Images for any agent.** Every agent can generate images through OpenAI or Gemini, with your API key. An agent building a landing page can make its own hero image.
- **Talk instead of type.** Dictate with push-to-talk, and have an agent's reply read aloud when it's done.
- **Disk space under control.** Once a session's pull request merges, it offers to clean up its worktree, and Home offers to free space when the disk runs low.

![The inbox: a conflict to decide, an approval and questions waiting on you](docs/images/inbox.png)

![The usage report: totals, daily spend by model and a breakdown per model](docs/images/usage-reports.png)

## Fits into your company's tools

- **Jira.** Link a project to a Jira Cloud space. Its tasks show in the project and the ones assigned to you show on Home. Triage and the Automated Workflow take tasks labelled for CodeFactory, and their pull requests carry the task's key in the title.
- **SonarQube.** When a Sonar quality gate fails on a pull request, CodeFactory reads why (the failing conditions, issues and hotspots) and hands it to the agent that fixes it.
- **Snyk and Wiz.** Connect your company's Snyk organization and Wiz tenant. A project's **Security** tab lists the open issues they report, and an agent fixes the ones you tick in one pull request.
- **A model gateway.** Send the utility model's side jobs through your company's Portkey gateway.
- **Your own npm registry.** Install and update CodeFactory from an internal registry. See [Internal npm distribution](docs/internal-npm.md).

CodeFactory only reads from these tools. Their credentials stay in your operating system's keychain, never with agents or in the browser.

## Safe by default

- **Private.** CodeFactory runs on your computer. Your code and conversations stay there. No account, no cloud service, no tracking.
- **Locked to your machine.** Only your own computer can reach CodeFactory, and every request needs a secret key unique to your install. Phone access is opt-in and password protected.
- **Risky actions ask first.** By default agents can edit and run ordinary commands in their own copy of the code. Anything risky comes to your inbox for approval first: changing files outside the project, force-pushing, deleting branches, installing software globally, or touching secrets. **Always allow this session** remembers a command by name, so you aren't asked again for each variant.
- **No stored logins.** CodeFactory uses your agents' and GitHub's own sign-ins and never stores them. Tokens for other tools and optional API keys go in your operating system's keychain.

Full details: [Security](docs/security.md). To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Get started

**You need**

- **Node.js 24.5 or newer**
- **git**, with your name and email set
- **At least one coding agent**, installed and signed in (see the table above)
- *Optional:* the **GitHub CLI** (`gh auth login`) for issues, pull requests and the factories
- *Optional:* **Chrome or Edge** for the built-in browser

**Run it**

```sh
npx codefactory
```

1. **The setup checklist** finds your agents, GitHub and git, and only asks about what's missing. Each problem has a one-click fix: an install command, or a **Sign in** button.
2. **Add a project.** Pick a folder on your computer, or paste a GitHub link to clone one.
3. **Start a session** and tell the agent what to build.

![The first-run setup checklist: Claude Code, GitHub Copilot and Cline, GitHub, git and a browser](docs/images/setup.png)

Something not working? Run `npx codefactory doctor` to check your setup from the terminal. For a full walkthrough, see [Getting started](docs/getting-started.md).

CodeFactory updates itself: when a new version is out, a banner offers **Update now**. Command-line options, settings files and update details are in the [Reference](docs/reference.md).

## FAQ

**Do I need API keys?**
No. CodeFactory uses your agents' own logins, including Claude and GitHub Copilot subscriptions. API keys are only an optional extra for image generation and some voice features. Check your provider's terms for how your plan may be used, especially for unattended work like the Automated Workflow.

**Where does my data go?**
Nowhere. It stays on your computer, in `~/.codefactory/`. The only network traffic is your agents talking to their providers, GitHub (if you use it), the company tools you connect, and any optional image or voice services you turn on.

**Is there telemetry?**
No. CodeFactory sends no usage data anywhere.

**Does it work without GitHub?**
Yes. Sessions, the workbench and automations all work on local folders. Pull requests and the factories need GitHub; their issues can also come from Jira.

**Will it mess up my code?**
No. Agents work in their own copies of your project on their own branches. Your own checkout and branch are never touched.

**What if I close the terminal?**
Agents in the middle of a task keep going. Run `codefactory` again and it picks up where it left off. `codefactory stop` stops everything.

**Which platforms does it run on?**
Windows, macOS and Linux, in your browser.

**Is the dark factory safe to leave running?**
Start with the Automated Workflow on a test repository with auto-merge off. Set a budget, the people you trust and the areas agents must not touch, and keep the kill switch in reach. See [The Automated Workflow and the dark factory](docs/software-factory.md).

## Documentation

| Guide | |
|---|---|
| [Getting started](docs/getting-started.md) | Install, setup, your first project and session |
| [Orchestration](docs/orchestration.md) | Chief, the Assistants and agent sessions |
| [Workbench](docs/workbench.md) | Changes, comments, undo, forks, hand-offs, files, terminal, browser and search |
| [GitHub](docs/github.md) | Issues, pull requests, checks, reviews and evidence |
| [Automations](docs/automations.md) | Background jobs, schedules and writing your own |
| [The Automated Workflow and the dark factory](docs/software-factory.md) | Modes, pipelines, trusted authors, the scout, the vision, limits and the kill switch |
| [How the factory loop works](docs/factory-loop.md) | What the factory does step by step |
| [Gated flows](docs/factory-gated-flows.md) | The gates each piece of work passes, and the rail that shows them |
| [Agent configuration](docs/agent-config.md) | Memory, skills, subagents, MCP servers and hooks |
| [Jira](docs/jira-issue-source.md) | Jira tasks as a project's issue source |
| [SonarQube](docs/sonar.md) | Sonar details for failed checks |
| [Teams meetings](docs/teams-meeting-source.md) | Teams meeting chats and transcripts as requirements sources |
| [Snyk and Wiz](docs/security-issues.md) | Listing and fixing the security issues they report |
| [Model gateway](docs/model-gateway.md) | Sending the utility model's side jobs through a company Portkey gateway |
| [Internal npm distribution](docs/internal-npm.md) | Installing and updating from your company's registry |
| [Voice and images](docs/voice-and-images.md) | Dictation, read-aloud and image generation |
| [Usage and costs](docs/usage-and-costs.md) | Reports, budgets and rate limits |
| [Security](docs/security.md) | The security model in detail |
| [Troubleshooting](docs/troubleshooting.md) | `doctor`, logs and common problems |
| [Reference](docs/reference.md) | Settings, data folder, command-line options and updates |
| [Architecture](docs/architecture.md) | How CodeFactory is built |

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) to get set up, and [CHANGELOG.md](CHANGELOG.md) for what's changed.

## License

[MIT](LICENSE) © 2026 pmgijo
