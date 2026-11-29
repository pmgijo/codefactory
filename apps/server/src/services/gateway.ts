import type { GatewayConfig, ProviderInfo, Settings } from "@codefactory/contracts";
import type { SecretStore } from "./secrets";

/** Why a configured gateway is not being used, for Settings. Null when it is, or is off. */
export function gatewayProblem(settings: Settings["gateway"], hasKey: boolean): string | null {
  if (!settings.enabled) return null;
  if (!settings.url) return "Enter the gateway address.";
  if (!hasKey) return "Add the gateway API key.";
  return null;
}

/**
 * The gateway to send a provider's agent (§7.6), or undefined: when it is off, when the address
 * or key is missing, or when the provider's agent can't be pointed at one
 * (`capabilities.gateway`). With no gateway the session starts exactly as it always has.
 */
export async function resolveGateway(
  providerId: string,
  deps: {
    settings: () => Settings["gateway"];
    secrets: Pick<SecretStore, "get">;
    providers: () => readonly Pick<ProviderInfo, "id" | "capabilities">[];
  },
): Promise<GatewayConfig | undefined> {
  const settings = deps.settings();
  if (!settings.enabled || !settings.url) return undefined;
  const supported = deps.providers().find((p) => p.id === providerId)?.capabilities.gateway;
  if (!supported) return undefined;
  const apiKey = await deps.secrets.get("gateway.apiKey");
  if (!apiKey) return undefined;
  return {
    kind: settings.kind,
    url: settings.url,
    apiKey,
    ...(settings.providerSlug ? { providerSlug: settings.providerSlug } : {}),
    ...(settings.model ? { model: settings.model } : {}),
  };
}
