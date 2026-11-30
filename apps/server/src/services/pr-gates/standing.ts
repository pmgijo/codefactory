import {
  gateFails,
  type PrGateRecord,
  type PrGateStanding,
  type ProjectCheck,
  type Session,
  unallowedFindings,
} from "@codefactory/contracts";
import { diffRulesCheck, gatesCheck } from "../factory/gate-checks";
import { isFactorySession } from "../factory/starter";

/**
 * Where the gates of a session's pull request stand (§9 Gates on a session's pull request).
 * Pure: the service says what is running and what a run waits for.
 */

/**
 * Whether a session's pull request is gated: an agent session outside the factory (the factory
 * gates its own items' pull requests), that can change code, with its Checks switch on.
 */
export function sessionGated(session: Session): boolean {
  if (session.role !== "agent" || isFactorySession(session)) return false;
  return session.autonomy !== "read_only" && Boolean(session.checks?.untilPass);
}

/** The record's results of the project's `pr` gates on `head`. */
export function resultsAt(record: PrGateRecord | undefined, head: string) {
  return (record?.gates ?? []).filter((r) => r.head === head && r.source === "pr");
}

/** What fails on `head`: the head's own failing gates and the findings nobody allowed. */
export function failuresAt(
  record: PrGateRecord | undefined,
  head: string,
  defined: readonly ProjectCheck[],
) {
  const commands = new Set(defined.map((g) => g.command));
  const gates = resultsAt(record, head).filter((r) => commands.has(r.command) && gateFails(r));
  const read = record?.diffRules?.head === head ? record.diffRules : null;
  const findings = read ? unallowedFindings(read.findings, record?.allowances ?? []) : [];
  return { gates, findings };
}

export interface StandingInputs {
  /** `sessionGated` of the session the pull request's gates run in; false when it has none. */
  gated: boolean;
  head: string | null;
  /** The project's `pr` gates. */
  defined: ProjectCheck[];
  record: PrGateRecord | undefined;
  /** The gate running on the head now, as views call it. */
  running: string | null;
  /** What a run waits for, when some gates haven't run on the head. */
  waiting: string | null;
}

/** Where the gates stand on the pull request's head. */
export function prGateStanding(i: StandingInputs): PrGateStanding {
  const { head } = i;
  if (!i.gated) {
    return {
      state: "off",
      head,
      detail: "Checks are switched off for its session, so nothing ran on this pull request",
    };
  }
  if (!head) {
    return { state: "waiting", head, detail: "Waiting for GitHub to say what its head commit is" };
  }
  const gates = gatesCheck({
    defined: i.defined,
    results: resultsAt(i.record, head),
    waiting: null,
  });
  const read = i.record?.diffRules?.head === head ? i.record.diffRules : null;
  const rules = diffRulesCheck({ result: read, allowances: i.record?.allowances ?? [] });
  const failed = [gates, rules].filter((c) => c.state === "fail");
  if (failed.length > 0) {
    return { state: "failed", head, detail: failed.map((c) => c.detail).join(" ") };
  }
  if (gates.state === "pending" && i.running) {
    return { state: "running", head, detail: `Running ${i.running}` };
  }
  if (gates.state === "pending") {
    return { state: "waiting", head, detail: i.waiting ?? gates.detail };
  }
  if (rules.state === "pending") return { state: "waiting", head, detail: rules.detail };
  const notes = [gates.state === "pass" ? gates.detail : null, rules.detail].filter(Boolean);
  return { state: "passed", head, detail: notes.length > 0 ? notes.join("; ") : null };
}
