import {
  type Classification,
  type FactoryItem,
  type FactoryLoop,
  type GithubIssue,
  jiraKeyOf,
  type Project,
  type WorkType,
} from "@codefactory/contracts";
import { errorMessage } from "../errors";
import { classifyIssue, TYPE_LABEL } from "./classify";
import { type FactoryContext, raiseInbox } from "./context";
import { issueHeld, itemHeld } from "./hold";
import { jiraTypeLabels } from "./intake-jira";
import { slugify } from "./policy";
import { regressionInboxId } from "./revert-blocked";
import { isTrustedAuthor, trustedLogins } from "./trust";

/**
 * Intake and "Identify type" (§10.1): issues opened on GitHub become work items. Issues by
 * trusted authors are classified as a bug, a feature or a docs change and queued for an agent;
 * issues by anyone else are listed as ignored and nothing runs on them (no model call either)
 * until a person lets them in. A failed check on the default branch is reported to the user.
 */

/** Label on issues the factory created or took on. */
export const FACTORY_LABEL = "codefactory-factory";

/** Classifications per tick (each may call the utility model). */
const CLASSIFY_PER_TICK = 3;

/** What each pipeline does next, for the comment on the issue. */
const NEXT_STEPS: Record<WorkType, string> = {
  bug: "Reproduce → Create fix → Review fix → Merge",
  feature: "Analyze → Implement → Review → Merge",
  docs: "Implement docs change → Merge",
};

/** A work key for an item without an issue yet. */
export function candidateWorkKey(title: string): string {
  return `factory:${slugify(title)}`;
}

/**
 * Whether intake takes an issue in once nothing holds it back: it was opened after the factory
 * was switched on, or labelled for it.
 */
export function takenIn(loop: FactoryLoop, issue: GithubIssue): boolean {
  // GitHub timestamps have second precision and clocks drift: allow a minute of slack.
  const since = loop.enabledAt ? Date.parse(loop.enabledAt) - 60_000 : Number.POSITIVE_INFINITY;
  const opened = issue.createdAt ? Date.parse(issue.createdAt) : 0;
  return issue.labels.includes(FACTORY_LABEL) || opened >= since;
}

/**
 * New issues (opened after the factory was switched on, or labelled for it) become items:
 * trusted ones wait to be classified, untrusted ones are ignored. While the account CodeFactory
 * uses on GitHub is unknown, issues by authors not listed by name wait for the next tick
 * rather than being ignored by mistake. A held issue (`hold.ts`) isn't taken in until released.
 */
export async function intakeIssues(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
): Promise<FactoryLoop> {
  const items = ctx.store.items(project.id);
  const known = new Set(items.flatMap((i) => (i.issue ? [i.issue.number] : [])));
  const openIssues = ctx.github.openIssues(project.id);
  const open = new Set(openIssues.map((i) => i.number));
  const fresh = openIssues.filter(
    (issue) => !known.has(issue.number) && !issueHeld(issue) && takenIn(loop, issue),
  );
  const ignored = items.filter((i) => i.stage === "ignored");
  if (fresh.length === 0 && ignored.length === 0) return loop;
  const viewer = await ctx.github.viewerLogin().catch(() => null);
  const trusted = trustedLogins(project.factoryLimits, viewer);

  for (const issue of fresh.sort((a, b) => a.number - b.number)) {
    const ok = isTrustedAuthor(issue.author, trusted);
    if (!ok && viewer === null) continue;
    const by = issue.author ? `@${issue.author}` : "an unknown author";
    ctx.store.createItem({
      projectId: project.id,
      workKey: `issue:${issue.number}`,
      title: issue.title,
      summary: (issue.body ?? "").slice(0, 8_000),
      source: "issue",
      stage: ok ? "candidate" : "ignored",
      trust: ok ? "trusted" : "untrusted",
      author: issue.author,
      issue: { number: issue.number, url: issue.url, title: issue.title },
      reason: ok ? null : `Opened by ${by}, who is not a trusted author`,
    });
  }

  // Someone added the author to the trusted list since, or the issue was closed meanwhile.
  for (const item of ignored) {
    const closed =
      item.issue !== null &&
      !open.has(item.issue.number) &&
      ctx.github.issue(project.id, item.issue.number)?.state === "closed";
    if (closed) {
      ctx.store.updateItem(item.id, (i) => ({
        ...i,
        stage: "rejected",
        reason: "The issue was closed on GitHub",
        finishedAt: ctx.now().toISOString(),
      }));
    } else if (isTrustedAuthor(item.author, trusted)) {
      ctx.store.updateItem(item.id, (i) => ({
        ...i,
        stage: "candidate",
        trust: "trusted",
        reason: null,
        note: `@${i.author} is now a trusted author`,
      }));
    }
  }
  return loop;
}

/**
 * Classify waiting items (oldest first, a few per tick) and queue them for an agent. A held one
 * (`hold.ts`) is parked: no model call until it is released.
 */
export async function classifyPending(ctx: FactoryContext, project: Project): Promise<void> {
  const pending = ctx.store
    .items(project.id, ["candidate"])
    .filter((i) => i.trust !== "untrusted" && !itemHeld(ctx, i))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(0, CLASSIFY_PER_TICK);
  for (const item of pending) {
    try {
      await classifyOne(ctx, project, item);
    } catch (error) {
      ctx.log?.(`factory: classify ${item.id}: ${errorMessage(error)}`);
      ctx.store.updateItem(item.id, (i) => ({
        ...i,
        note: `Classification failed: ${errorMessage(error)}`,
      }));
    }
  }
}

/** The labels "Identify type" reads: the GitHub issue's, or the Jira task's with its type. */
function labelsOf(ctx: FactoryContext, project: Project, item: FactoryItem): string[] {
  if (item.issue) return ctx.github.issue(project.id, item.issue.number)?.labels ?? [];
  const key = jiraKeyOf(item.workKey);
  const task = key ? ctx.jira?.tasks(project.id).find((t) => t.key === key) : undefined;
  return task ? jiraTypeLabels(task) : [];
}

async function classifyOne(ctx: FactoryContext, project: Project, item: FactoryItem) {
  const labels = labelsOf(ctx, project, item);
  const classification = await classifyIssue(
    { title: item.title, body: item.summary, labels },
    (system, prompt) => ctx.complete("factory classification", system, prompt),
    ctx.now(),
  );
  const { type } = classification;
  // Work from a Jira task is tracked on the task: no GitHub issue is made for it.
  const jira = item.source === "jira";
  const issue = item.issue ?? (jira ? null : await createIssueFor(ctx, project, item, type));
  const updated = ctx.store.updateItem(item.id, (i) => ({
    ...i,
    stage: "backlog",
    type,
    classification,
    issue,
    workKey: issue ? `issue:${issue.number}` : i.workKey,
    note: null,
  }));
  // A new issue already says what it is; an existing one hears it in a comment.
  if (item.issue) await announceType(ctx, project.id, updated, classification);
}

/** Label the issue with its type and say on it which pipeline it goes down. */
export async function announceType(
  ctx: FactoryContext,
  projectId: string,
  item: FactoryItem,
  classification: Classification,
): Promise<void> {
  if (!item.issue) return;
  const { type } = classification;
  await ctx.github
    .labelIssue(projectId, item.issue.number, [FACTORY_LABEL, TYPE_LABEL[type]])
    .catch(() => undefined);
  const why: Record<Classification["by"], string> = {
    label: "from its label",
    model: `${classification.confidence} confidence`,
    heuristic: "from its wording",
    scout: "by the scout",
    system: "by CodeFactory",
    user: "by a maintainer",
    pm: "by the Assistant",
  };
  await ctx.github
    .comment(
      projectId,
      item.issue.number,
      [
        `**CodeFactory software factory**: classified as a **${type}** (${why[classification.by]}). ${classification.rationale}`,
        "",
        `Next: ${NEXT_STEPS[type]}.${item.trust === "admitted" ? " This issue was let in by hand, so a person merges the result." : ""}`,
      ].join("\n"),
    )
    .catch((error: unknown) => ctx.log?.(`factory: comment: ${errorMessage(error)}`));
}

/** Items without an issue (from before 0.6) get one, so all work is traceable on GitHub. */
async function createIssueFor(
  ctx: FactoryContext,
  project: Project,
  item: FactoryItem,
  type: WorkType,
) {
  const criteria = item.acceptanceCriteria;
  return ctx.github
    .createIssue(project.id, {
      title: item.title,
      body: [
        item.summary,
        ...(criteria.length
          ? ["", "## Acceptance criteria", ...criteria.map((c) => `- [ ] ${c}`)]
          : []),
        "",
        `_Filed by the CodeFactory factory (${item.source}). Pipeline: ${NEXT_STEPS[type]}._`,
        `<!-- codefactory:factory item=${item.id} -->`,
      ].join("\n"),
      labels: [FACTORY_LABEL, TYPE_LABEL[type]],
    })
    .catch((error: unknown) => {
      ctx.log?.(`factory: creating the issue for ${item.id}: ${errorMessage(error)}`);
      return null;
    });
}

/** Inbox id of "CI on the default branch didn't run" (one per project, updated per commit). */
export const mainCiNotRunInboxId = (projectId: string) =>
  `inbox:factory-main-ci-not-run:${projectId}`;

/** Inbox id of a failed default-branch check (one per project). */
export const mainCiFailedInboxId = (projectId: string) =>
  `inbox:factory-main-ci-failed:${projectId}`;

/**
 * CI on the default branch's head never started (GitHub's billing or spending limit): nothing is
 * filed, and the user is told once per commit, since no code is wrong.
 */
function noteMainCiNotRun(ctx: FactoryContext, project: Project, sha: string, names: string[]) {
  ctx.log?.(
    `factory: ${project.id}: CI on ${sha.slice(0, 7)} was not started (${names.join(", ")})`,
  );
  raiseInbox(ctx, {
    id: mainCiNotRunInboxId(project.id),
    kind: "message",
    notify: "factory",
    priority: "low",
    projectId: project.id,
    title: "CI on the default branch didn't run",
    body: `GitHub didn't start ${names.join(", ")} on ${sha.slice(0, 7)}, so there is no CI result for it. This is usually GitHub Actions billing or a spending limit (Settings › Billing on GitHub). No issue was filed: nothing in the code is known to be broken.`,
  });
}

/**
 * Report failed default-branch checks without creating a GitHub issue or starting another agent.
 * Checks GitHub never started are not failures (`MainHead.notRun`).
 */
export async function intakeFailedChecks(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
): Promise<FactoryLoop> {
  // Regressions after factory merges are handled by the watch step.
  if (ctx.store.items(project.id, ["watching"]).length > 0) return loop;
  const regression = ctx.store
    .items(project.id, ["reverted"])
    .some((item) => ctx.inbox.find(regressionInboxId(item.id))?.status === "open");
  if (regression) {
    const existing = ctx.inbox.find(mainCiFailedInboxId(project.id));
    if (existing?.status === "open")
      ctx.inbox.close(existing, "resolved", { note: "The regression has its own inbox item" });
    return loop;
  }
  const head = await ctx.mainCi.head(ctx.github, project.id);
  if (!head) return loop;
  const inboxId = mainCiFailedInboxId(project.id);
  if (head.checks === "success") {
    const existing = ctx.inbox.find(inboxId);
    if (existing?.status === "open")
      ctx.inbox.close(existing, "resolved", { reason: "main_ci_green" });
    return loop;
  }
  if (head.checks !== "failure") {
    if (head.checks !== "none" || !head.notRun?.length) return loop;
    if (loop.seenFailedShas.includes(head.sha)) return loop;
    noteMainCiNotRun(ctx, project, head.sha, head.notRun);
    return { ...loop, seenFailedShas: [...loop.seenFailedShas, head.sha].slice(-20) };
  }
  const failing = head.failed.join(", ") || "CI";
  const body = `Checks fail on the default branch at ${head.sha}: ${failing}. Check whether an existing pull request or agent is already fixing the failure before starting new work. No GitHub issue or repair agent was created.`;
  const existing = ctx.inbox.find(inboxId);
  const resolvedGreen =
    existing?.resolution !== null &&
    typeof existing?.resolution === "object" &&
    !Array.isArray(existing.resolution) &&
    existing.resolution.reason === "main_ci_green";
  if (existing?.body === body && !resolvedGreen) return loop;
  raiseInbox(ctx, {
    id: inboxId,
    kind: "message",
    notify: "needs_you",
    priority: "high",
    projectId: project.id,
    title: "CI failed on the default branch",
    body,
  });
  return loop;
}
