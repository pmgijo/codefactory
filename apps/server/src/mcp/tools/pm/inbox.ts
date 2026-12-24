import { INBOX_ACT_NOTIFY, type InboxItem } from "@codefactory/contracts";
import { z } from "zod";
import type { AppServices } from "../../../services/container";
import { defineTool, ToolError } from "../../define";

/**
 * What a project's Assistant may resolve as stale: triage decisions, and messages that only
 * inform. A message a person has to act on (`notify` needs_you or failure), approvals, questions
 * and every other kind stay with the user.
 */
export function pmMayResolve(item: Pick<InboxItem, "kind" | "notify">): boolean {
  if (item.kind === "triage") return true;
  return item.kind === "message" && !INBOX_ACT_NOTIFY.includes(item.notify);
}

/** Both tools exist only while `automations.tidyInbox` is on. */
const tidyInboxOn = (services: AppServices) => services.settings.get().automations.tidyInbox;

/** `list_inbox_items`: every open inbox item of the Assistant's project. */
export const listInboxItems = defineTool({
  name: "list_inbox_items",
  description:
    "Every open inbox item of this project: id, kind, title, linked issue and PR numbers, when it was raised, and whether you may resolve it with resolve_inbox_item. Use it to find stale items, such as a triage decision whose issue is already being worked on.",
  roles: ["pm"],
  scope: "project",
  isAvailable: tidyInboxOn,
  input: z.object({}),
  handler: async (_input, { services, projectId }) => {
    const items = services.inbox.list({ projectId });
    return {
      open: items.length,
      items: items.map((i) => ({
        id: i.id,
        kind: i.kind,
        title: i.title,
        issue: i.issue?.number ?? null,
        pr: i.pr?.number ?? null,
        createdAt: i.createdAt,
        youMayResolve: pmMayResolve(i),
      })),
    };
  },
});

/**
 * `resolve_inbox_item`: the Assistant closes a stale triage decision or informational message of
 * its project with a one-line reason, recorded as its own (`InboxSettlement` by `pm`). The item
 * stays in the inbox's history.
 */
export const resolveInboxItem = defineTool({
  name: "resolve_inbox_item",
  description:
    "Resolve a stale inbox item of this project with a one-line reason: a triage decision whose issue is already being worked on or no longer applies, or an informational message that no longer applies. Only triage decisions and informational messages; approvals, questions and messages that ask the user to act stay with the user. The item stays in the inbox history as resolved by you.",
  roles: ["pm"],
  scope: "project",
  isAvailable: tidyInboxOn,
  input: z.object({
    inboxItemId: z.string().min(1),
    reason: z.string().min(1).max(500).describe("Why it no longer needs the user, in one line"),
  }),
  handler: async ({ inboxItemId, reason }, { services, projectId }) => {
    if (!tidyInboxOn(services)) throw new ToolError("Tidying the inbox is turned off");
    const item = services.inbox.find(inboxItemId);
    if (!item || item.projectId !== projectId) {
      throw new ToolError(`No inbox item ${inboxItemId} in this project`);
    }
    if (item.status !== "open") throw new ToolError(`That item was already ${item.status}`);
    if (!pmMayResolve(item)) {
      throw new ToolError(
        "Only triage decisions and informational messages can be resolved here; this one stays with the user.",
      );
    }
    services.inbox.settle(item, { by: "pm", note: `The Assistant resolved it: ${reason}` });
    return `Resolved "${item.title}". It stays in the inbox history.`;
  },
});
