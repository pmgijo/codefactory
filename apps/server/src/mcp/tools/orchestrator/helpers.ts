import {
  HELPER_WORK_KIND,
  isHelperSession,
  messageFrom,
  ProviderId,
  StartSessionRequest,
} from "@codefactory/contracts";
import { z } from "zod";
import { slugify } from "../../../services/projects/project-service";
import { defineTool, ToolError } from "../../define";
import { compactSession, compactWork } from "../shared/helpers";
import { assertProviderLoaded } from "../shared/provider-choices";

const ENDED = new Set(["completed", "failed", "stopped"]);

/**
 * `start_helper` (§8.2): Chief's helper agent, for work on this computer that belongs to no
 * project and needs commands run. Project work still goes to the project's Assistant.
 */
export const startHelper = defineTool({
  name: "start_helper",
  description:
    "Start a helper agent for a task on this computer that belongs to no project and needs commands run (how much disk space is free and what uses it, checking a tool's version or setup). It works in a folder of its own at Supervised, so the user approves each edit and command; its result comes back to you as a notice when it finishes. For work in a project, ask that project's Assistant (ask_pm or message_pm) instead. For freeing space from CodeFactory's own worktrees, use clean_up_worktrees. The brief says what to find out or do, what to report, and whether it may change anything.",
  roles: ["orchestrator"],
  scope: "global",
  input: z.object({
    prompt: z
      .string()
      .min(1)
      .max(20_000)
      .describe(
        "The brief: the task, what to report back, and whether it may change anything (by default: find out and report, change nothing)",
      ),
    purpose: z.string().trim().min(1).max(300).describe("One line: what the helper is for"),
    provider: ProviderId.optional().describe(
      "Leave out to use the default provider for agents in Settings",
    ),
    model: z.string().min(1).optional(),
  }),
  handler: async (input, { services, sessionId }) => {
    await assertProviderLoaded(services, input.provider);
    const req = StartSessionRequest.parse({
      projectId: null,
      role: "agent",
      provider: input.provider,
      model: input.model,
      autonomy: "supervised",
      purpose: input.purpose,
      workKey: `${HELPER_WORK_KIND}:${slugify(input.purpose)}`,
      startedBy: { kind: "orchestrator", id: sessionId ?? undefined },
      input: { text: input.prompt, from: "orchestrator" },
    });
    const result = await services.sessions.start(req);
    switch (result.status) {
      case "started":
        return {
          status: "started",
          sessionId: result.sessionId,
          message:
            "The helper is working. Its result reaches you as a notice; tell the user in one line what it is doing meanwhile.",
        };
      case "conflict":
        return {
          status: "conflict",
          message:
            "A helper is already on the same task; nothing was started. Wait for its result, or send it more with message_helper.",
          existing: result.existing.map(compactWork),
        };
      default:
        return { status: result.status };
    }
  },
});

/** `list_helpers` (§8.2): Chief's helper agents, newest first. */
export const listHelpers = defineTool({
  name: "list_helpers",
  description:
    "Your helper agents, newest first, with status, purpose and result. Ended ones are left out unless includeEnded is true.",
  roles: ["orchestrator"],
  scope: "global",
  input: z.object({ includeEnded: z.boolean().optional() }),
  handler: async ({ includeEnded }, { services }) => {
    const list = services.sessionRepo
      .list({ role: "agent" })
      .filter(isHelperSession)
      .filter((s) => !s.archivedAt && (includeEnded || !ENDED.has(s.status)))
      .slice(0, 20);
    return { count: list.length, helpers: list.map(compactSession) };
  },
});

/** `message_helper` (§8.2): follow up with one of Chief's helper agents. */
export const messageHelper = defineTool({
  name: "message_helper",
  description:
    "Send one of your helper agents a follow-up (more to find out, or what the user agreed it may change). Queued while it is busy.",
  roles: ["orchestrator"],
  scope: "global",
  input: z.object({ sessionId: z.string().min(1), text: z.string().min(1).max(20_000) }),
  handler: async ({ sessionId, text }, { services }) => {
    const session = services.sessionRepo.find(sessionId)?.session;
    if (!session || !isHelperSession(session)) {
      throw new ToolError(`No helper agent ${sessionId}`);
    }
    const res = await services.sessions.send(
      session.id,
      { input: messageFrom("orchestrator", text), whenBusy: "queue" },
      "orchestrator",
    );
    return `Message ${res.status}.`;
  },
});
