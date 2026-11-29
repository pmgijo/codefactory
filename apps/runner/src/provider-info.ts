import type { ProviderInfo, RunnerBackendId } from "@codefactory/contracts";
import type { ProviderRegistry } from "@codefactory/providers";

/**
 * The providers as this runner reports them to the server. Only a local runner has a Chromium
 * next to it for the computer-use tools; a sandboxed runner's image has none yet, so its
 * providers never claim `computerUse`.
 */
export function reportedProviders(
  registry: ProviderRegistry,
  backend: RunnerBackendId,
): ProviderInfo[] {
  const providers = registry.info();
  if (backend === "local") return providers;
  return providers.map((p) => {
    const { computerUse: _dropped, ...capabilities } = p.capabilities;
    return { ...p, capabilities };
  });
}
