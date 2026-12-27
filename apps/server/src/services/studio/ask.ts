import type { StudioUsage } from "@codefactory/contracts";
import type { z } from "zod";
import { parseJsonObject } from "./prompts";
import type { StudioService } from "./studio-service";

/** How long one agent call may take. */
export const STEP_TIMEOUT_MS = 300_000;
/**
 * Each step gives up after this, even while the agent call (or its fallback to the next agent)
 * still waits, so a run never spins without an end. It is per step, not per run: a synthesis of a
 * big product takes many steps.
 */
export const STEP_DEADLINE_MS = STEP_TIMEOUT_MS + 60_000;

export type Asked<T> = { ok: true; data: T } | { ok: false; error: string };

/**
 * One agent call that answers JSON, parsed with `schema`. Gives up after `STEP_DEADLINE_MS`; the
 * error says why in words the person can act on.
 */
export async function askJson<T>(
  studio: StudioService,
  projectId: string,
  job: string,
  system: string,
  prompt: string,
  schema: z.ZodType<T>,
  opts: { onUsage?: (u: StudioUsage) => void; onFailure?: (why: string) => void } = {},
): Promise<Asked<T>> {
  const failures: string[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const gaveUp = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), STEP_DEADLINE_MS);
  });
  const text = await Promise.race([
    studio.complete(projectId, job, system, prompt, {
      timeoutMs: STEP_TIMEOUT_MS,
      onUsage: opts.onUsage,
      onFailure: (why) => {
        failures.push(why);
        opts.onFailure?.(why);
      },
    }),
    gaveUp,
  ]).finally(() => clearTimeout(timer));
  const why = failures.length > 0 ? ` (${failures.join("; ")})` : "";
  if (text === "timeout") {
    return {
      ok: false,
      error: `No answer after ${Math.round(STEP_DEADLINE_MS / 60_000)} minutes${why}. Check the agent in Settings, Agents.`,
    };
  }
  if (text === null) {
    return {
      ok: false,
      error: `No agent answered${why}. Check that an agent is installed and signed in (Settings, Agents).`,
    };
  }
  const parsed = schema.safeParse(parseJsonObject(text));
  return parsed.success
    ? { ok: true, data: parsed.data }
    : { ok: false, error: "The agent's answer couldn't be read." };
}

/** Run `work` on each item, at most `limit` at a time, in order of start. */
export async function eachLimited<T>(
  items: T[],
  limit: number,
  work: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await work(items[i] as T, i);
    }
  });
  await Promise.all(lanes);
}
