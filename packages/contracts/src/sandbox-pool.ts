import { z } from "zod";

/**
 * "Keep sandboxes ready" (`Settings.sandboxes.warmPool`, off by default): CodeFactory keeps a few
 * Docker sandboxes started and idle, so a new session in a container skips the container's start
 * and the runner's boot. An idle sandbox holds no session, clone, key or sign-in: those reach it
 * only once a session takes it, exactly as for a sandbox started for that session. It is kept
 * shaped like the last sandbox a session used (image, limits, network and its allow-list,
 * certificates, agents), and a session takes one only when its own sandbox would be the same.
 */

/** The idle sandboxes kept when nothing else is set: small, for a laptop. */
export const SANDBOX_POOL_DEFAULT = 2;
/** The most idle sandboxes CodeFactory keeps. */
export const SANDBOX_POOL_MAX = 4;
/** The runner record id (and so container name, `codefactory-pool-…`) of an idle sandbox. */
export const SANDBOX_POOL_PREFIX = "pool-";
/** The session and project labels of an idle sandbox, which has neither. */
export const SANDBOX_POOL_OWNER = "pool";

/** `GET /api/execution/sandbox-pool`: what the pool holds now. */
export const SandboxPoolStatus = z.object({
  /** "Keep sandboxes ready" and the sandbox kill switch are both on. */
  enabled: z.boolean(),
  /** How many idle sandboxes it keeps. */
  size: z.int().min(0),
  /** Idle sandboxes ready to take. */
  ready: z.int().min(0),
  /** Idle sandboxes being started. */
  starting: z.int().min(0),
  /** Whether it knows what shape to keep: none until a session has used a sandbox. */
  shaped: z.boolean(),
  /** The last error starting one, if any; cleared by the next that starts. */
  lastError: z.string().nullable(),
});
export type SandboxPoolStatus = z.infer<typeof SandboxPoolStatus>;
