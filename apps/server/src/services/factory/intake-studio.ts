import type { FactoryItemStage, Project } from "@codefactory/contracts";
import { errorMessage } from "../errors";
import type { FactoryContext } from "./context";

/**
 * The Automated Workflow's intake from Product Studio's backlog (§10.1 Intake): the stories a
 * person accepted there, highest impact first. Only as many as could start soon are taken, so
 * the rest stay in the backlog, where they can still be changed or turned down. Stories a person
 * sends themselves are in the queue already, whichever source is picked.
 */

const WAITING: FactoryItemStage[] = ["candidate", "backlog"];

export async function intakeStudioStories(ctx: FactoryContext, project: Project): Promise<void> {
  if (!ctx.studio) return;
  const waiting = ctx.store
    .items(project.id)
    .filter((i) => i.source === "studio" && WAITING.includes(i.stage)).length;
  const room = project.factoryLimits.maxConcurrentSessions - waiting;
  if (room <= 0) return;
  try {
    await ctx.studio.takeAccepted(project.id, room);
  } catch (error) {
    ctx.log?.(`factory: reading the Product Studio backlog: ${errorMessage(error)}`);
  }
}
