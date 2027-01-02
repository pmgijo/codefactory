import { createHash } from "node:crypto";
import type { StudioUsage } from "@codefactory/contracts";
import type { z } from "zod";
import { parseIssue } from "./lenient";
import { firstModels } from "./models";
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

export type Asked<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: string;
      /** The reply that couldn't be read, cut short, so the person can see what came back. */
      raw?: string;
      /** Why it couldn't be read, for the repair prompt. */
      issue?: string;
    };

/**
 * One agent call that answers JSON, parsed with `schema`, tried once more if it fails. Each try
 * gives up after `STEP_DEADLINE_MS`; the error says why in words the person can act on.
 */
export async function askJson<T>(
  studio: StudioService,
  projectId: string,
  job: string,
  system: string,
  prompt: string,
  schema: z.ZodType<T>,
  opts: {
    onUsage?: (u: StudioUsage) => void;
    onFailure?: (why: string) => void;
    /** Told that the first try failed and why, as the second starts. */
    onRetry?: (why: string) => void;
    /**
     * Answer from the database when the same agent job was asked exactly this before. The prompt
     * holds the code itself, so a saved answer stops matching as soon as that code changes.
     */
    reuse?: boolean;
    /** With reuse: ask again even when an answer is saved, and save the new one in its place. */
    fresh?: boolean;
    /** With reuse: answer only from what is saved, asking no agent; not ok when nothing is. */
    savedOnly?: boolean;
    onReuse?: () => void;
  } = {},
): Promise<Asked<T>> {
  // A step given another model is asked again; one left to the utility model keeps its answers.
  const by = opts.reuse ? firstModels(job, studio.deps.models?.()) : [];
  const asks = `${by.length > 0 ? `${JSON.stringify(by)}\n` : ""}${job}\n${system}\n${prompt}`;
  const key = opts.reuse ? createHash("sha256").update(asks).digest("hex") : null;
  const saved =
    key && !opts.fresh ? schema.safeParse(studio.deps.store.answer(projectId, key)) : null;
  if (saved?.success) {
    opts.onReuse?.();
    return { ok: true, data: saved.data };
  }
  if (opts.savedOnly) return { ok: false, error: "Not saved" };
  const keep = (asked: Asked<T>): Asked<T> => {
    if (key && asked.ok) studio.deps.store.keepAnswer(projectId, key, job, asked.data);
    return asked;
  };
  const asked = await askOnce(studio, projectId, job, system, prompt, schema, opts);
  if (asked.ok) return keep(asked);
  opts.onRetry?.(asked.error);
  // A reply that couldn't be read is asked again with what was wrong with it.
  const retry =
    asked.raw !== undefined
      ? `${prompt}\n\n## Your last answer couldn't be read\nProblem: ${asked.issue ?? "not valid JSON"}.\nAnswer again with only the JSON object in the shape asked for: no prose, no code fence.`
      : prompt;
  const second = await askOnce(studio, projectId, job, system, retry, schema, opts);
  return second.ok ? keep(second) : { ...second, error: `${second.error} (tried twice)` };
}

async function askOnce<T>(
  studio: StudioService,
  projectId: string,
  job: string,
  system: string,
  prompt: string,
  schema: z.ZodType<T>,
  opts: { onUsage?: (u: StudioUsage) => void; onFailure?: (why: string) => void },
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
  const json = parseJsonObject(text);
  const parsed = schema.safeParse(json);
  if (parsed.success) return { ok: true, data: parsed.data };
  const issue = json === null ? "no JSON object found in the reply" : parseIssue(parsed.error);
  return {
    ok: false,
    error: `The agent's answer couldn't be read (${issue})`,
    raw: text.slice(0, 4_000),
    issue,
  };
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
