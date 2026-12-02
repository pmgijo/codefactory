import { z } from "zod";
import { defineTool, ToolError } from "../define";

const GB = 1024 ** 3;
const gb = (bytes: number | null) => (bytes === null ? null : Math.round((bytes / GB) * 10) / 10);

/**
 * Chief's and the Assistants' way to free disk space (§9): list the finished worktrees, then
 * clean up the ones the person agreed to. The cleanup is the Archive button's: a worktree with
 * uncommitted changes is kept, and one that is working or has an open pull request isn't touched.
 * An Assistant sees and cleans only its own project's.
 */
export const cleanUpWorktrees = defineTool({
  name: "clean_up_worktrees",
  description:
    "Free disk space by removing finished worktrees: sessions whose pull request was merged or closed, or that have been idle for the cleanup's days with no open pull request. Call it without sessionIds first: it changes nothing and lists the free space and the finished worktrees with their sizes. Show the person that list and ask which to remove; then call it again with the sessionIds they agreed to. Each one is archived and its worktree removed; one with uncommitted changes is kept, and one that is working or has an open pull request is never touched. The branches stay, so nothing pushed is lost.",
  roles: ["orchestrator", "pm"],
  scope: "global",
  input: z.object({
    projectId: z
      .string()
      .min(1)
      .optional()
      .describe("Only this project's worktrees. An Assistant always gets its own project's."),
    sessionIds: z
      .array(z.string().min(1))
      .min(1)
      .max(500)
      .optional()
      .describe(
        "The finished worktrees' session ids to remove, as the person agreed. Leave out to list them.",
      ),
  }),
  handler: async (input, { services, projectId: own, role }) => {
    const projectId = role === "pm" ? own : (input.projectId ?? null);
    const status = services.disk.status();
    const candidates = status.candidates.filter((c) => !projectId || c.projectId === projectId);
    if (!input.sessionIds) {
      return {
        freeGb: gb(status.freeBytes),
        totalGb: gb(status.totalBytes),
        low: status.low,
        finished: candidates.map((c) => ({
          sessionId: c.sessionId,
          title: c.title,
          reason: c.reason,
          prNumber: c.prNumber,
          idleDays: c.idleDays,
          sizeGb: gb(c.sizeBytes),
        })),
        note: status.measuring
          ? "Some sizes are still being measured; they show as null."
          : undefined,
      };
    }
    const allowed = new Set(candidates.map((c) => c.sessionId));
    const outside = input.sessionIds.filter((id) => !allowed.has(id));
    if (outside.length > 0) {
      throw new ToolError(
        `Not finished worktrees${projectId ? " in this project" : ""}: ${outside.join(", ")}. List them first and pass only those ids.`,
      );
    }
    const result = await services.disk.cleanup(input.sessionIds);
    return {
      removed: result.removed.map((r) => r.sessionId),
      kept: result.kept,
      freedGb: gb(result.freedBytes),
    };
  },
});
