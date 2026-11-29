import {
  agentEventToNewEvent,
  CHECK_RUN_NOTICE,
  type CheckRunData,
  type CheckRunOutcome,
  checkRunItemId,
  type Item,
  type ProjectCheck,
} from "@codefactory/contracts";
import type { EventStore } from "../../events/store";
import { errorMessage } from "../errors";
import { cardMessage } from "./checks";

/** A check run in progress: the turn its card belongs to, and how it ended once it has. */
export interface ActiveRun {
  threadId: string;
  turnId: string;
  data: CheckRunData;
  /** The gates of this run, in the order of `data.checks`. */
  gates: ProjectCheck[];
  /** The latest turn checkpoint when the run began; null when there is none to compare with. */
  checkpoint: number | null;
  outcome?: CheckRunOutcome;
}

/** Write the run's card into the turn it follows: running, or ended with its outcome. */
export function writeCard(
  store: EventStore,
  sessionId: string,
  run: ActiveRun,
  log?: (message: string) => void,
): void {
  const data: CheckRunData = {
    ...run.data,
    checks: run.data.checks.map((c) => ({ ...c })),
    ...(run.outcome ? { outcome: run.outcome } : {}),
  };
  const item: Item = {
    id: checkRunItemId(run.turnId),
    kind: "notice",
    status: run.outcome ? "completed" : "in_progress",
    level: run.outcome && run.outcome !== "passed" ? "warning" : "info",
    code: CHECK_RUN_NOTICE,
    message: cardMessage(data, run.outcome),
    data,
  };
  try {
    store.append([
      agentEventToNewEvent(sessionId, {
        type: run.outcome ? "item.completed" : "item.updated",
        threadId: run.threadId,
        turnId: run.turnId,
        item,
      }),
    ]);
  } catch (error) {
    log?.(`checks for ${sessionId}: card: ${errorMessage(error)}`);
  }
}
