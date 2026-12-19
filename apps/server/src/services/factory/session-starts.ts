import type {
  DiscoveryArea,
  FactoryItem,
  ReasoningEffort,
  StartSessionRequest,
  StartSessionRequestInit,
  TurnTier,
  UserInput,
} from "@codefactory/contracts";
import type { AgentChoice } from "./agent-choice";
import { type BriefLessons, builderPrompt, reviewerPrompt } from "./prompts";
import { revertPrompt } from "./prompts-revert";

/**
 * What each of the factory's agent sessions is started with (§8.2, §10.1): its purpose, work
 * key, workspace and brief. `FactorySessions` (`sessions.ts`) adds the role, the starter and the
 * default workspace, and starts it through the normal session service.
 */

/** Work key of the dark factory's scout (one long-lived session per project). */
export const SCOUT_WORK_KEY = "factory:scout";
/** Work key prefix of the scout's area reviewers ("lenses": one long-lived session per area). */
export const LENS_WORK_KEY_PREFIX = "factory:lens:";
/** Work key prefix of the integrators that take a factory pull request over. */
export const INTEGRATE_WORK_KEY_PREFIX = "factory:integrate:";
/** Work key prefix of the independent reviewers of factory pull requests. */
export const REVIEW_WORK_KEY_PREFIX = "factory:review:";

/**
 * A brief or follow-up from the factory loop, recorded as the factory's so the transcript shows
 * it as a Markdown card headed "Factory" instead of the user's plain text.
 */
export function brief(text: string, tier?: TurnTier): UserInput {
  return { text, attachments: [], from: "factory", ...(tier ? { tier } : {}) };
}

/** Where a factory session starts: a provider, and a model and effort when one is chosen. */
export type StartOn = { provider: string; model: string | null; effort?: ReasoningEffort | null };

/**
 * A start request's provider, and its model and effort only when chosen. `FactorySessions` drops
 * an effort the model doesn't offer before it starts the session.
 */
function on(agent: StartOn): Pick<StartSessionRequestInit, "provider" | "model" | "effort"> {
  return {
    provider: agent.provider,
    ...(agent.model ? { model: agent.model } : {}),
    ...(agent.effort ? { effort: agent.effort } : {}),
  };
}

/**
 * Where a session that joins a piece of work starts (§10.1, One worktree per piece of work): in
 * the work's worktree on disk (`path`; `baseBranch` is what the work started from), or, when the
 * work has none, in one this session creates on the pull request's own branch (`create`).
 */
export type WorkPlace =
  | { path: string; baseBranch: string }
  | { create: { headBranch: string; baseBranch: string } };

function workspaceOf(place: WorkPlace): NonNullable<StartSessionRequest["workspace"]> {
  if ("path" in place) return { mode: "existing", path: place.path };
  // The PR's own branch, so whichever agent works here later pushes to the same pull request.
  const { headBranch } = place.create;
  return { mode: "worktree", branch: headBranch, baseRef: `origin/${headBranch}`, fetch: true };
}

/** The dark factory's scout, with its first round's brief. */
export function scoutStart(
  projectId: string,
  text: string,
  agent: AgentChoice,
): StartSessionRequestInit {
  return {
    projectId,
    ...on(agent),
    purpose: "Factory scout: review the app against the vision and file the work",
    workKey: SCOUT_WORK_KEY,
    scope: { area: "factory-scout" },
    title: "Factory scout",
    input: brief(text),
  };
}

/** One of the scout's area reviewers (long-lived, one per review area). */
export function lensStart(
  projectId: string,
  area: DiscoveryArea,
  text: string,
  agent: AgentChoice,
): StartSessionRequestInit {
  const name = area.replace("_", " ");
  return {
    projectId,
    ...on(agent),
    purpose: `Factory area reviewer: review ${name}`,
    workKey: `${LENS_WORK_KEY_PREFIX}${area}`,
    scope: { area: `factory-lens-${area}` },
    title: `Factory area reviewer: ${name}`,
    input: brief(text),
  };
}

/** An item's builder, in a worktree of its own. */
export function builderStart(
  item: FactoryItem,
  vision: string,
  agent: StartOn,
  lessons: BriefLessons,
  tier?: TurnTier,
): StartSessionRequestInit {
  const step = item.type ? ` (${item.type})` : "";
  return {
    projectId: item.projectId,
    ...on(agent),
    purpose: `Factory${step}: ${item.title}`.slice(0, 300),
    workKey: item.workKey,
    title: item.title.slice(0, 200),
    issue: item.issue ?? undefined,
    // The project's turn gates run after each turn that changes code (§10.1 Turn gates for
    // builders). Ignored in a project without checks.
    untilChecksPass: true,
    input: brief(builderPrompt(item, vision, lessons), tier),
  };
}

/** What a reviewer is started with, beside the item and where it works. */
export interface ReviewerStart {
  vision: string;
  reviewer: StartOn;
  note: string | null;
  autoMerge: boolean;
  /** A brief of its own instead of the whole review (a conflict resolution's re-check). */
  text?: string;
  /** The project's lessons for the whole review's brief (`lessons.ts`). */
  lessons: BriefLessons;
  /** The step's tier and where it ran (`UserInput.tier`), recorded on the first message. */
  tier?: TurnTier;
  /** The holdout checks' instructions, while the project has them on (`prompts-holdout.ts`). */
  holdout?: string;
}

/**
 * An item's reviewer, in the work's worktree (§10.1, One worktree per piece of work): the one on
 * disk at `place.path`, offline. When the work has none yet (`place.create`: a revert PR opened
 * through the API, an author whose session is gone), this session creates it on the PR's own
 * branch, fetched from origin by CodeFactory before it starts, and the caller records it as the
 * work's, so every later agent shares it. `place` is null for a review with no pull request to
 * place it by: it gets a new worktree.
 */
export function reviewerStart(
  item: FactoryItem,
  place: WorkPlace | null,
  s: ReviewerStart,
): StartSessionRequestInit {
  const localBase = !place
    ? null
    : "create" in place
      ? `origin/${place.create.baseBranch}`
      : place.baseBranch;
  return {
    projectId: item.projectId,
    ...on(s.reviewer),
    purpose: `Factory review: ${item.title}`.slice(0, 300),
    workKey: `${REVIEW_WORK_KEY_PREFIX}${item.pr?.number ?? item.id}`,
    title: `Review: ${item.title}`.slice(0, 200),
    issue: item.issue ?? undefined,
    workspace: place ? workspaceOf(place) : { mode: "worktree" },
    input: brief(
      s.text ??
        reviewerPrompt(
          item,
          s.vision,
          s.note,
          localBase,
          s.autoMerge,
          s.lessons,
          s.holdout ?? null,
        ),
      s.tier,
    ),
  };
}

/**
 * An integrator: a fresh session that takes a factory PR over because the session that wrote it
 * is gone. It works in the work's worktree when one is on disk (`place.path`, which the caller
 * has brought to the PR's branch at its head), and creates one on that branch, fetched by
 * CodeFactory, only when none is. Either way the branch is the PR's, so `create_pull_request`
 * updates the same pull request.
 */
export function integratorStart(
  item: FactoryItem,
  pr: { number: number; headBranch: string },
  text: string,
  agent: AgentChoice,
  place: WorkPlace,
): StartSessionRequestInit {
  return {
    projectId: item.projectId,
    ...on(agent),
    purpose: `Factory integration: resolve the conflicts of #${pr.number}`,
    workKey: `${INTEGRATE_WORK_KEY_PREFIX}${pr.number}`,
    title: `Integrate #${pr.number}: ${item.title}`.slice(0, 200),
    issue: item.issue ?? undefined,
    workspace: workspaceOf(place),
    input: brief(text),
  };
}

/** The agent writing an automatic revert. */
export function revertStart(
  projectId: string,
  merge: { sha: string; prNumber: number; title: string },
  agent: AgentChoice,
): StartSessionRequestInit {
  return {
    projectId,
    ...on(agent),
    purpose: `Factory: revert #${merge.prNumber} after a CI regression`,
    workKey: `factory:revert:${merge.sha.slice(0, 7)}`,
    title: `Revert #${merge.prNumber}`,
    input: brief(revertPrompt(merge)),
  };
}
