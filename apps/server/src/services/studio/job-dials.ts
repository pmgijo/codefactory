import { AsyncLocalStorage } from "node:async_hooks";
import {
  STUDIO_DIAL_DEFAULTS,
  type StudioDialJob,
  type StudioJobDial,
  type StudioModelKind,
} from "@codefactory/contracts";
import type { ModelChoice } from "../utility";
import { ProviderSplit } from "./provider-split";
import type { StudioService } from "./studio-service";

/**
 * Each long job's dial (its widget): how many of its pieces run side by side, and, when set, the
 * providers its agent calls are spread over. A running job reads the dial each time it starts a
 * piece or a call, so a change holds at once; turning it up wakes the job to start more.
 */

/** The dial a call belongs to, by its job's name; null for every other call (routed as before). */
export function dialOfJob(job: string): StudioDialJob | null {
  if (/^studio\.(parity|parity\.settle|contract|search\.points)$/.test(job)) return "compare";
  if (/^studio\.codebase\b/.test(job)) return "readNew";
  if (job === "studio.legacy") return "readOld";
  if (/^studio\.(breakdown|rework|story-repeats|planned-already)\b/.test(job)) return "plan";
  return null;
}

/**
 * The model for a call the split sends to `provider`: the settings' own choice when it names
 * that provider, else for checking the provider's small model (Haiku, also on GitHub Copilot) and
 * for judgement the provider's default. Models stay the settings' to choose.
 */
export const CHECKING_MODEL: Readonly<Record<string, string>> = {
  claude: "haiku",
  copilot: "claude-haiku-4.5",
};
export function modelFor(
  provider: string,
  kind: StudioModelKind,
  first: ModelChoice[],
): ModelChoice {
  const set = first.find((c) => c.provider === provider);
  if (set) return set;
  return { provider, model: kind === "checking" ? (CHECKING_MODEL[provider] ?? null) : null };
}

/** The unit (a capability, a part of the code) the calls made inside `work` belong to. */
const unitScope = new AsyncLocalStorage<string>();
export const inUnit = <T>(unit: string, work: () => Promise<T>): Promise<T> =>
  unitScope.run(unit, work);
/** The unit of the call being made now, if any. */
export const currentUnit = (): string | undefined => unitScope.getStore();

export class JobDials {
  private readonly splits = new Map<string, ProviderSplit>();
  private readonly wakes = new Map<string, Set<() => void>>();

  constructor(private readonly studio: StudioService) {}

  /** The dial of `job` in this project, as saved (today's numbers when never turned). */
  dial(projectId: string, job: StudioDialJob): StudioJobDial {
    return this.studio.doc(projectId).dials?.[job] ?? STUDIO_DIAL_DEFAULTS[job];
  }

  /** Turn a job's dial; a running job follows it at once. */
  set(projectId: string, job: StudioDialJob, dial: StudioJobDial): void {
    this.studio.update(projectId, (d) => ({ ...d, dials: { ...d.dials, [job]: dial } }));
    for (const wake of this.wakes.get(`${projectId}:${job}`) ?? []) wake();
  }

  /**
   * A job starts: its lanes as the dial says now, a way to be woken when it turns, and (for the
   * project's calls of that job) the providers it spreads over. `end` when the job is over.
   */
  start(projectId: string, job: StudioDialJob) {
    const key = `${projectId}:${job}`;
    const providers = () =>
      this.dial(projectId, job).providers ?? {
        claude: { on: false, calls: 1 },
        copilot: { on: false, calls: 1 },
      };
    const split = new ProviderSplit(providers, (p) => this.studio.deps.isDown?.(p) ?? false);
    this.splits.set(key, split);
    const mine = new Set<() => void>();
    this.wakes.set(key, mine);
    return {
      lanes: () => this.dial(projectId, job).lanes,
      /** The provider a unit's calls stay on, while the dial spreads them. */
      providerOf: (unit: string) =>
        this.dial(projectId, job).providers ? split.providerOf(unit) : null,
      /** Give a unit its provider as it starts, while the dial spreads the calls. */
      assign: (unit: string) => (this.dial(projectId, job).providers ? split.assign(unit) : null),
      calls: () => split.total(),
      listen: (wake: () => void) => {
        mine.add(wake);
      },
      end: () => {
        if (this.splits.get(key) === split) this.splits.delete(key);
        if (this.wakes.get(key) === mine) this.wakes.delete(key);
      },
    };
  }

  /** The split a call of `job` uses: only while that job runs, and only when its dial spreads. */
  splitFor(projectId: string, job: string): ProviderSplit | undefined {
    const dial = dialOfJob(job);
    if (!dial || !this.dial(projectId, dial).providers) return undefined;
    return this.splits.get(`${projectId}:${dial}`);
  }
}
