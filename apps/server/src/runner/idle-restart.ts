import { errorMessage } from "../services/errors";
import type { RunnerClient } from "./client";

/** How long the runner is up before an idle restart. */
export const IDLE_RESTART_AFTER_MS = 6 * 60 * 60_000;
/** How often the server looks. */
export const IDLE_CHECK_MS = 5 * 60_000;

export interface RunnerIdleRestartDeps {
  /** The switch (`settings.providerProcesses.restartWhenIdle`). */
  enabled: () => boolean;
  runner: Pick<RunnerClient, "runnerStartedAt" | "request" | "restartRunner">;
  /** Whether any session is working or about to (queued, starting, running, waiting). */
  busy: () => boolean;
  now?: () => number;
  log?: (message: string) => void;
}

/**
 * A runner that has been up for hours restarts while nothing needs it: once it is up
 * `IDLE_RESTART_AFTER_MS`, the next check that finds no session working or queued and no terminal
 * open asks for the same drain and restart as Settings' Restart runner. Sessions carry on through
 * their resume tokens with their next message. Only a runner the server launches restarts.
 */
export class RunnerIdleRestart {
  private timer: NodeJS.Timeout | undefined;
  private checking = false;

  constructor(private readonly deps: RunnerIdleRestartDeps) {}

  start(): void {
    this.timer ??= setInterval(() => void this.check(), IDLE_CHECK_MS);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Restart the runner when it is due and idle. True when a restart was asked for. */
  async check(): Promise<boolean> {
    if (this.checking || !this.deps.enabled()) return false;
    this.checking = true;
    try {
      const started = this.deps.runner.runnerStartedAt();
      const now = this.deps.now?.() ?? Date.now();
      if (!started || now - Date.parse(started) < IDLE_RESTART_AFTER_MS) return false;
      if (this.deps.busy()) return false;
      const status = await this.deps.runner.request({ name: "runner.status" });
      const working = status.sessions.some((s) => s.state !== "idle");
      if (status.draining || working || status.ptys.length > 0 || this.deps.busy()) return false;
      const hours = Math.floor((now - Date.parse(started)) / 3_600_000);
      await this.deps.runner.restartRunner(`Idle after ${hours} hours up`);
      this.deps.log?.(`runner: up ${hours} hours and idle; restarting it`);
      return true;
    } catch (error) {
      this.deps.log?.(`runner: idle restart skipped: ${errorMessage(error)}`);
      return false;
    } finally {
      this.checking = false;
    }
  }
}
