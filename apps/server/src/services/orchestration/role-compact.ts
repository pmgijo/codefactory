import type { Session, Usage } from "@codefactory/contracts";
import { clipKeepingEnd } from "./digest";

/**
 * Context, in tokens, from which an Assistant or the orchestrator is compacted or started fresh
 * before a wake-up for notices. These sessions live for the whole project, and every API call of
 * a turn re-reads the whole conversation, so a turn that only reacts to a PR update can cost
 * tens of millions of tokens once the context has grown to hundreds of thousands (§7.1,
 * *Compaction*).
 */
export const ROLE_COMPACT_TOKENS = 150_000;

/**
 * Whether a role session whose provider last reported `usage` is over the cap: its context is at
 * least `ROLE_COMPACT_TOKENS`, or half its window when that is smaller. Never when the provider
 * reported no context size.
 */
export function compactBeforeWake(usage: Usage | null | undefined): boolean {
  const used = usage?.contextTokens;
  if (used === undefined) return false;
  const window = usage?.contextWindow;
  const threshold = window
    ? Math.min(ROLE_COMPACT_TOKENS, Math.floor(window / 2))
    : ROLE_COMPACT_TOKENS;
  return used >= threshold;
}

/** What a reset carries over from the retired conversation (all read from what is stored). */
export interface CarryOverSource {
  /** The person's latest messages to the role, oldest first. */
  userMessages: string[];
  /** The role's last reply. */
  lastReply: string | null;
  /** The Assistant's project notes (its durable memory), when it has them. */
  notes: string | null;
}

const MESSAGE_MAX = 400;
const NOTES_MAX = 4_000;

/**
 * The note a fresh role session starts with after an automatic reset: what the person last
 * asked, where the role left off, and its notes. Built from stored text, with no model call, so
 * it costs nothing, always works and never depends on the provider; open requests, running work
 * and PRs in flight come from the status digest and the notices that arrive with every wake.
 */
export function carryOverNote(source: CarryOverSource): string {
  const lines = [
    "<codefactory_carry_over>",
    "Your conversation grew large, so CodeFactory started you fresh. Carried over from the earlier conversation (the status digest above is current):",
  ];
  if (source.userMessages.length > 0) {
    lines.push("Latest messages from the person, oldest first:");
    for (const m of source.userMessages) lines.push(`- ${clipKeepingEnd(m, MESSAGE_MAX)}`);
  }
  if (source.lastReply) lines.push(`Your last reply: ${clipKeepingEnd(source.lastReply)}`);
  if (source.notes?.trim()) {
    lines.push(
      "Your project notes (read_project_notes has them in full):",
      clipKeepingEnd(source.notes, NOTES_MAX),
    );
  }
  lines.push("</codefactory_carry_over>");
  return lines.join("\n");
}

export interface RoleContextDeps {
  usage(sessionId: string): Usage | null | undefined;
  /** Running or queued work the role's reset would cut across (its project, or any for Chief). */
  workInFlight(session: Session): boolean;
  compact(sessionId: string): Promise<unknown>;
  /** Start the role fresh ("Start fresh", `RoleSessions.startFresh`); rejects when refused. */
  startFresh(session: Session): Promise<Session>;
  carryOver(session: Session): CarryOverSource;
  log?: (message: string) => void;
}

/** What `RoleContext.prepare` did before a wake. */
export type RolePreparation =
  | { action: "none"; session: Session }
  | { action: "compacting"; session: Session }
  | { action: "reset"; session: Session; carry: string };

/**
 * The size policy for the long-lived role sessions, applied before a wake for notices: over the
 * cap, with work in flight, the conversation is compacted; with nothing in flight it is started
 * fresh, carrying `carryOverNote` over. Neither ever holds a wake up for good: when the compaction
 * or the reset can't start or fails, the wake goes to the session as it is.
 */
export class RoleContext {
  constructor(private readonly deps: RoleContextDeps) {}

  async prepare(session: Session): Promise<RolePreparation> {
    if (!compactBeforeWake(this.deps.usage(session.id))) return { action: "none", session };
    const tokens = this.deps.usage(session.id)?.contextTokens;
    if (!this.deps.workInFlight(session)) {
      try {
        const carry = carryOverNote(this.deps.carryOver(session));
        const fresh = await this.deps.startFresh(session);
        this.deps.log?.(`orchestration: ${session.id} (${tokens} tokens) started fresh`);
        return { action: "reset", session: fresh, carry };
      } catch (error) {
        this.deps.log?.(`orchestration: fresh start of ${session.id}: ${String(error)}`);
        return { action: "none", session };
      }
    }
    try {
      await this.deps.compact(session.id);
      this.deps.log?.(`orchestration: compacting ${session.id} (${tokens} tokens) before a wake`);
      return { action: "compacting", session };
    } catch (error) {
      this.deps.log?.(`orchestration: compacting ${session.id}: ${String(error)}`);
      return { action: "none", session };
    }
  }
}
