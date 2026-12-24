import type { GithubIssue, RawEventEnvelope, Settings } from "@codefactory/contracts";
import type { EventStore } from "../../events/store";
import { errorMessage } from "../errors";
import type { InboxService } from "../inbox-service";
import { triageItemId } from "./triage";

export interface TriageOnCloseDeps {
  store: EventStore;
  inbox: InboxService;
  settings: () => Settings;
  /** The issue as last synced from GitHub (`GithubStore.issue`). */
  issue: (projectId: string, number: number) => GithubIssue | undefined;
  log?: (message: string) => void;
}

/**
 * Tidy inbox (`automations.tidyInbox`): a "Should I take this on?" decision closes once its
 * issue is closed on GitHub, as the sync sees it, with a note saying so. It stays in the inbox's
 * history. A pass at start closes the decisions of issues closed while CodeFactory was stopped.
 * Reopening the issue doesn't bring the decision back; the next triage run raises it again.
 */
export class TriageOnClose {
  private unsubscribe: (() => void) | undefined;

  constructor(private readonly deps: TriageOnCloseDeps) {}

  start(): void {
    this.unsubscribe = this.deps.store.subscribe((events) => {
      // After commit, so settling appends its own batch.
      setImmediate(() => this.guard(() => this.onEvents(events)));
    });
    setImmediate(() => this.guard(() => this.catchUp()));
  }

  stop(): void {
    this.unsubscribe?.();
  }

  /** Close every open triage decision whose issue the sync has as closed. Returns their ids. */
  catchUp(): string[] {
    if (!this.deps.settings().automations.tidyInbox) return [];
    const closed: string[] = [];
    for (const item of this.deps.inbox.list({ status: "open" })) {
      if (item.kind !== "triage" || !item.projectId || !item.issue) continue;
      if (item.id !== triageItemId(item.projectId, item.issue.number)) continue;
      const issue = this.deps.issue(item.projectId, item.issue.number);
      if (issue?.state === "closed" && this.close(issue)) closed.push(item.id);
    }
    return closed;
  }

  private onEvents(events: RawEventEnvelope[]): void {
    if (!this.deps.settings().automations.tidyInbox) return;
    for (const e of events) {
      if (e.type !== "issue.updated" && e.type !== "issue.opened") continue;
      const { issue } = e.payload as { issue: GithubIssue };
      if (issue.state === "closed") this.close(issue);
    }
  }

  /** Settle the issue's open decision, if it has one. */
  private close(issue: GithubIssue): boolean {
    const item = this.deps.inbox.find(triageItemId(issue.projectId, issue.number));
    if (item?.status !== "open") return false;
    const how =
      issue.stateReason === "not_planned"
        ? "closed as not planned"
        : issue.stateReason === "duplicate"
          ? "closed as a duplicate"
          : "closed";
    this.deps.inbox.settle(item, { by: "codefactory", note: `Issue #${issue.number} ${how}` });
    return true;
  }

  private guard(work: () => unknown): void {
    try {
      work();
    } catch (error) {
      this.deps.log?.(`triage on close: ${errorMessage(error)}`);
    }
  }
}
