import type { Session, UserInputInit } from "@codefactory/contracts";
import type { CodeFactoryClient, SendMode } from "@/lib/api";

/**
 * Send a message to a session the way the composer does. Agent sessions take it directly
 * (sent now, or queued behind a running turn); orchestrator and PM sessions go through
 * orchestration, which adds the fresh status digest (§8.4).
 */
export async function sendToSession(
  client: CodeFactoryClient,
  session: Session,
  input: UserInputInit,
  mode: SendMode,
): Promise<string | undefined> {
  // A session failover handed off may pass the message on: the session it went to.
  if (session.role === "agent")
    return (await client.sendMessage(session.id, input, mode)) ?? undefined;
  await client.orchestration.send(
    session.role,
    session.projectId,
    input,
    mode === "steer" ? "steer" : "queue",
  );
}
