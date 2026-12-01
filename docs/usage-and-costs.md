# Usage and costs

CodeFactory keeps a ledger of every turn's usage across every provider, project and kind of work, and turns it into reports you can trust: each figure says where it came from.

Open **Usage** in the top bar.

![The usage report](images/usage-reports.png)

## The ledger

Every turn records a **usage delta**, computed from the provider's own numbers (Claude reports cumulative session totals, so CodeFactory stores the per-turn difference; OpenCode reports every model call with its tokens and cost, so a turn is their sum, subagents included):

- input, output, cache-read and cache-write tokens, and reasoning tokens where reported;
- cost in USD;
- the session, project, provider, model, role (orchestrator, PM or agent), who started it, the automation (if any) and the time.

The ledger lives in your local database, never anywhere else.

## Honest cost labels

| Label | Means |
|---|---|
| **Reported** | The provider returned a USD cost for the turn |
| **Estimated** (shown with ≈) | Tokens multiplied by the price table for that model |
| **API-equivalent** | You're on a subscription login (claude.ai, ChatGPT, Cursor or a Google login in Gemini CLI): this is what the same work would cost on API credits, not what you're billed |

The billing mode comes from how each CLI reports its login: API keys and console accounts are pay-per-token; claude.ai, ChatGPT and Cursor logins are subscriptions (a Cursor API key bills your Cursor plan too). Gemini CLI's Google login counts as a subscription; its Gemini API key and Vertex AI logins pay per token. OpenCode reports how each of its providers is connected (API key, OAuth, environment).

### The price table

CodeFactory bundles list prices for current Claude and OpenAI models, taken from the providers' pricing pages. Open **Prices** on the Usage page to see them and to add or override a model's price; your entries win over the bundled table. Turns whose model has no price and no reported cost are counted as **unpriced**, so a missing price never hides spend silently.

OpenCode usually reports each turn's cost itself. When it doesn't (OpenCode's free models, or a provider it has no prices for), OpenCode model ids such as `anthropic/claude-opus-5-5` and `openai/gpt-5.5` are priced from the Claude and OpenAI rows; other vendors' models are unpriced unless you add a price for the full id under provider `opencode`.

Cursor bills through your Cursor plan and reports no prices, so its turns show the token counts and context use the CLI reports (when it reports them) and count as **unpriced**. Add a price under provider `cursor` if you want an estimate.

Gemini CLI reports each turn's tokens (cached and thinking tokens included) and its context use, but no cost. Add prices under provider `gemini` for the models you use if you want estimates; until then its turns count as **unpriced**.

## Reports

- **Range:** today, 7, 30 or 90 days, or a custom range, in your timezone.
- **Totals:** cost, tokens, cache hit rate, average cost per session and per merged PR.
- **Daily spend chart**, stacked by **provider**, **model**, **project**, **role** or **started by**, in cost or tokens. **Click a bar** to drill into the sessions behind it.
- **Breakdown table** for the chosen dimension: share of spend, cost, tokens, turns and sessions.
- **Top sessions** by cost.
- **Automation and factory spend**, per automation.
- **Export CSV** of the ledger rows in range.

### In context

- Each **session header** shows its cost and tokens; each **turn footer** shows what that turn took.
- Each **project page** has a spend card (today, 7 days, this month).
- The **factory budget meter** reads from the same ledger, so the factory's limits and your reports always agree.
- The factory panel's **Scorecard** shows the cost per merge of each builder and reviewer, by provider and model, from the same ledger and with the same labels (see [the scorecard](software-factory.md#the-scorecard)).

## Rate limits

CodeFactory records each provider's limit status as the provider reports it: Claude's 5-hour and weekly windows, and Codex's rate-limit snapshots. The Usage page shows how much of each window is used and when it resets. When a window reaches **85%** (configurable) you get an inbox item, before you hit the wall.

## Budgets and alerts

Add budgets on the Usage page:

- **Daily** or **monthly**, for **all projects** or one project, in USD.
- A **warning** share (default 80%) and the limit itself. Crossing either raises an inbox item and a notification, once per budget and period.

Budgets are alerts; they don't stop work. To hard-stop autonomous work on spend, use the [factory's daily budget](software-factory.md#settings-and-limits).

### Provider budgets

When your company gives you an allowance per provider (say US$360 a week of Claude, or 150,000 credit points a month of GitHub Copilot), add it under **Budgets** on the Usage page: the provider, the amount, a unit and a period.

- **Units.**
  - **US dollars**: the recorded cost from the ledger (the provider's own figure, else the tokens priced from the price table). This is API-equivalent, what the work would cost on API credits, not your company's bill.
  - **Tokens**: uncached input plus output tokens from the ledger. Cache reads and cache writes are not counted; reasoning tokens are already part of output.
  - **Requests**: one per turn CodeFactory starts on that provider (a user or agent prompt, compactions included), whether or not the provider reported usage for it. Tool calls inside a turn don't count.
  - **Credits**: requests times the model's multiplier, the way metered plans such as GitHub Copilot's count premium requests: a cheaper model can count 0 or less than 1 per request, a premium one several. The model is the one the turn's usage was recorded under, else the session's model. **Verify it** against your company's Copilot usage page, since one turn is counted as one request.

  If you don't know what your company's "credit" counts (tokens, premium requests or dollars), ask your admin; you can change the unit later.
- **Credit multipliers.** Under the budgets, **Credit multipliers** holds credits per request by model: a provider, a model id or prefix (matched exactly, else by the longest prefix), the multiplier, the date it was checked and an optional source link. None are built in. Copy them from your company's GitHub Copilot plan or GitHub's published model multipliers. **A model without a multiplier counts 1 per request**; the panel lists the models used this period that have none, each with a button to add it, and the top bar's tooltip names them too.
- **Periods.** **Weekly** runs from Monday 00:00 to the end of Sunday, **monthly** is the calendar month, both in the usage timezone (the machine's unless you set one).
- **Top bar.** With at least one provider budget, the top bar's Usage link shows a meter per provider, such as `Claude $212 / $360 wk` and `GitHub Copilot 48k / 150k credits mo`, with a slim bar that turns amber at the warning share and red when over. Hover or focus it for the period's dates, the exact figures and the unit (for credits, the counting rule and any models still missing a multiplier); click it to open Usage. On narrower windows only the bars show. Without provider budgets it shows today's spend as before.
- **Alerts.** Reaching the warning share (default 80%) and passing the limit each raise an inbox item, once per budget and period.

## Where it's stored

| | |
|---|---|
| Ledger | `~/.codefactory/codefactory.db` |
| Prices, budgets, provider budgets, credit multipliers, warning level, timezone | `~/.codefactory/usage-settings.json` |

## API

The local API (install token as a bearer token) exposes the same data: `GET /api/usage/report?from=YYYY-MM-DD&to=YYYY-MM-DD` (optional `projectId`, `provider`, `model`, `role`), `GET /api/usage/export.csv`, `GET /api/usage/limits`, `GET /api/usage/budgets` (project budgets in `budgets`, provider budgets in `providers`), and `GET` / `PUT /api/usage/settings`.
