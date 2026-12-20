import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import {
  SANDBOX_POOL_OWNER,
  SANDBOX_POOL_PREFIX,
  SANDBOX_POOL_SIZE,
  type SandboxPoolStatus,
  type SandboxRef,
  SandboxSpec,
  sandboxRefFor,
} from "@codefactory/contracts";
import { readJsonFile, writeJsonFile } from "../json-file";
import { errorMessage } from "../services/errors";
import type { ExecutionBackend } from "./backend";

/**
 * "Keep sandboxes ready" (`sandbox-pool.ts` in contracts, off by default). Starting a sandbox is
 * the slow part of a session in a container: the volume, the container and the runner's boot. The
 * pool does that ahead of time for a few sandboxes shaped like the last one a session used, and
 * `SandboxService.place` takes one when the session's own sandbox would be the same; it starts a
 * replacement in the background. An idle sandbox holds no session, clone, key or sign-in: they
 * reach it over its runner link only after a session takes it, as for any sandbox.
 *
 * Bounded: at most `size` idle sandboxes of one shape, ever. A new shape replaces the old ones;
 * turning it off, or a smaller size, removes idle ones; the idle ones are removed when the server
 * stops, and any left from before (a crash) when it starts. Off, it does nothing at all.
 */

/** A sandbox's spec without its owner: what makes two sandboxes interchangeable. */
export type PoolShape = Omit<SandboxSpec, "recordId" | "sessionId" | "projectId">;

/** One idle sandbox. */
interface Idle {
  recordId: string;
  ref: SandboxRef;
  key: string;
}

export interface SandboxPoolDeps {
  docker: ExecutionBackend;
  /** The two switches (`Settings.sandboxes`); read each time. */
  settings: () => { enabled: boolean; warmPool: boolean };
  /** How many idle sandboxes to keep (default `SANDBOX_POOL_SIZE`; tests use another). */
  size?: number;
  /** Where the last shape is kept, so the pool can fill again after a restart. */
  shapeFile: string;
  /** Whether a runner record took this sandbox (it is then a session's, never the pool's). */
  taken: (recordId: string) => boolean;
  log?: (message: string) => void;
}

/** A shape's identity: its fields in a fixed order, the allow-list sorted. */
export function shapeKey(shape: PoolShape): string {
  const { allowHosts, ...rest } = shape;
  const entries = Object.entries(rest)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([entries, allowHosts ? [...allowHosts].sort() : null]);
}

/** Whether a container's runner record id is one the pool made. */
export function isPoolRecord(recordId: string | null): boolean {
  return recordId?.startsWith(SANDBOX_POOL_PREFIX) ?? false;
}

export class SandboxPool {
  private idle: Idle[] = [];
  private starting = 0;
  private shape: { key: string; spec: PoolShape } | undefined;
  private lastError: string | null = null;
  private stopped = false;

  constructor(private readonly deps: SandboxPoolDeps) {}

  /** Both switches on. */
  enabled(): boolean {
    const s = this.deps.settings();
    return s.enabled && s.warmPool;
  }

  private size(): number {
    return this.enabled() ? (this.deps.size ?? SANDBOX_POOL_SIZE) : 0;
  }

  status(): SandboxPoolStatus {
    return {
      enabled: this.enabled(),
      size: this.size(),
      ready: this.idle.length,
      starting: this.starting,
      shaped: this.shape !== undefined || this.savedShape() !== null,
      lastError: this.lastError,
    };
  }

  /**
   * An idle sandbox of exactly this shape, now the caller's, or undefined (then it starts its
   * own). One that stopped or vanished meanwhile is removed and the next is tried.
   */
  async take(shape: PoolShape): Promise<{ recordId: string; ref: SandboxRef } | undefined> {
    if (!this.enabled()) return undefined;
    const key = shapeKey(shape);
    while (true) {
      const i = this.idle.findIndex((s) => s.key === key);
      if (i < 0) return undefined;
      const [found] = this.idle.splice(i, 1);
      if (!found) return undefined;
      const state = await this.deps.docker.state(found.ref).catch(() => null);
      if (state === "running") {
        this.deps.log?.(`sandbox pool: ${found.ref.container} taken`);
        return { recordId: found.recordId, ref: found.ref };
      }
      void this.discard(found);
    }
  }

  /**
   * A session just used a sandbox of this shape: keep the pool full of that shape, in the
   * background. Nothing happens while the pool is off.
   */
  want(shape: PoolShape): void {
    if (!this.enabled() || this.stopped) return;
    const key = shapeKey(shape);
    if (this.shape?.key !== key) {
      this.shape = { key, spec: shape };
      this.saveShape(shape);
    }
    this.fill();
  }

  /**
   * Bring the pool in line with the settings and the shape: remove idle sandboxes of another
   * shape or above the size, start new ones up to it. Called on `want`, at start and when the
   * settings change.
   */
  fill(): void {
    if (this.stopped) return;
    const size = this.size();
    const key = this.shape?.key;
    for (const extra of this.idle.filter((s, i) => s.key !== key || i >= size)) {
      this.idle = this.idle.filter((s) => s !== extra);
      void this.discard(extra);
    }
    const spec = this.shape?.spec;
    if (!spec || !key) return;
    while (this.idle.length + this.starting < size) {
      this.starting += 1;
      void this.startOne(spec, key).finally(() => {
        this.starting -= 1;
      });
    }
  }

  private async startOne(spec: PoolShape, key: string): Promise<void> {
    const recordId = `${SANDBOX_POOL_PREFIX}${randomBytes(4).toString("hex")}`;
    try {
      const ref = await this.deps.docker.provision(
        SandboxSpec.parse({
          ...spec,
          recordId,
          sessionId: SANDBOX_POOL_OWNER,
          projectId: SANDBOX_POOL_OWNER,
        }),
      );
      // Settings or shape may have changed while it started: keep it only if it still fits.
      if (this.stopped || this.shape?.key !== key || this.idle.length >= this.size()) {
        await this.deps.docker.remove(ref).catch(() => undefined);
        return;
      }
      this.idle.push({ recordId, ref, key });
      this.lastError = null;
    } catch (error) {
      // No retry loop: the next session's `want` tries again.
      this.lastError = errorMessage(error);
      this.deps.log?.(`sandbox pool: could not start one: ${this.lastError}`);
    }
  }

  private async discard(s: Idle): Promise<void> {
    await this.deps.docker
      .remove(s.ref)
      .catch((error: unknown) =>
        this.deps.log?.(`sandbox pool: removing ${s.ref.container}: ${errorMessage(error)}`),
      );
  }

  /**
   * At server start: remove idle sandboxes left from before (a session's own are kept, even one
   * that came from the pool), then, when on, fill the pool with the last shape on this version's
   * image. Docker not answering is only logged. On a machine where the pool was never used (no
   * shape file), it does nothing.
   */
  async start(image: () => Promise<string>): Promise<void> {
    // Never used on this machine: nothing to clean, and nothing is asked of Docker.
    if (!existsSync(this.deps.shapeFile)) return;
    try {
      const left = await this.deps.docker.list();
      for (const s of left) {
        if (!isPoolRecord(s.recordId) || this.deps.taken(s.recordId as string)) continue;
        await this.discard({
          recordId: s.recordId as string,
          ref: sandboxRefFor(s.container),
          key: "",
        });
      }
    } catch (error) {
      this.deps.log?.(`sandbox pool: listing leftovers: ${errorMessage(error)}`);
    }
    if (!this.enabled()) return;
    const saved = this.savedShape();
    if (!saved) return;
    try {
      this.want({ ...saved, image: await image() });
    } catch (error) {
      this.lastError = errorMessage(error);
    }
  }

  /** Remove every idle sandbox and start no more (the server is stopping). */
  async stop(): Promise<void> {
    this.stopped = true;
    const idle = this.idle;
    this.idle = [];
    await Promise.all(idle.map((s) => this.discard(s)));
  }

  private savedShape(): PoolShape | null {
    const raw = readJsonFile(this.deps.shapeFile);
    const parsed = SandboxSpec.omit({ recordId: true, sessionId: true, projectId: true }).safeParse(
      raw,
    );
    return parsed.success ? parsed.data : null;
  }

  private saveShape(shape: PoolShape): void {
    try {
      writeJsonFile(this.deps.shapeFile, shape);
    } catch (error) {
      this.deps.log?.(`sandbox pool: saving its shape: ${errorMessage(error)}`);
    }
  }
}
