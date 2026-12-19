import type { GatewayConfig, ProviderInfo, Session } from "@codefactory/contracts";
import type { SandboxService } from "../sandboxes";

/**
 * The gateway found on this machine, for a session that runs in a Docker sandbox while "Agents in
 * sandboxes" is on and its provider can use a gateway (`execution/agents/service.ts`). Undefined
 * for every other session, so one on this machine or on another runner keeps its own sign-in, and
 * nothing is read while the switch is off.
 */
export async function sandboxGateway(
  sandboxes: Pick<SandboxService, "agents" | "recordFor"> | undefined,
  providers: readonly Pick<ProviderInfo, "id" | "capabilities">[],
  session: Pick<Session, "provider" | "runnerId">,
): Promise<GatewayConfig | undefined> {
  const agents = sandboxes?.agents;
  if (!agents?.enabled()) return undefined;
  if (!providers.find((p) => p.id === session.provider)?.capabilities.gateway) return undefined;
  if (!sandboxes?.recordFor(session)) return undefined;
  return agents.gateway().catch(() => undefined);
}
