import type { GatewayConfig } from "@codefactory/contracts";

/**
 * How each agent is pointed at a model gateway (§7.6). A gateway is one company-run address that
 * agents call instead of their provider's own API; today that is Portkey. Each function returns
 * only the variables its agent reads, which then win over anything the user's own environment
 * sets. Nothing here is logged or stored: the values hold the gateway's API key.
 */

/** The gateway's address without a trailing slash or `/v1`. */
export function gatewayRoot(url: string): string {
  return url.trim().replace(/\/+$/, "").replace(/\/v1$/i, "");
}

/** The OpenAI-style address (`…/v1`) that Chat Completions clients call. */
export function gatewayV1(url: string): string {
  return `${gatewayRoot(url)}/v1`;
}

/** A value that goes into a header must be one line, or it could add headers of its own. */
function oneLine(name: string, value: string): string {
  if (/[\r\n]/.test(value)) throw new Error(`The gateway ${name} must be a single line`);
  return value;
}

/**
 * Claude Code: Anthropic's own variables, with Portkey's headers. The base address has no `/v1`,
 * the key goes both as the bearer token and in `x-portkey-api-key`, and the provider slug
 * (`@anthropic-prod`) says whose models and keys Portkey uses. The model, when set, is the
 * gateway's model id; Portkey needs it explicit for providers whose ids differ from Anthropic's.
 */
export function claudeGatewayEnv(gateway: GatewayConfig): Record<string, string> {
  const key = oneLine("API key", gateway.apiKey);
  const headers = [`x-portkey-api-key: ${key}`];
  const slug = gateway.providerSlug?.trim();
  if (slug) headers.push(`x-portkey-provider: ${oneLine("provider slug", slug)}`);
  const model = gateway.model?.trim();
  return {
    ANTHROPIC_BASE_URL: gatewayRoot(gateway.url),
    ANTHROPIC_AUTH_TOKEN: key,
    ANTHROPIC_CUSTOM_HEADERS: headers.join("\n"),
    ...(model ? { ANTHROPIC_MODEL: oneLine("model", model) } : {}),
  };
}

/**
 * GitHub Copilot CLI's bring-your-own-key mode: setting `COPILOT_PROVIDER_BASE_URL` turns it on
 * and needs no GitHub sign-in. It speaks OpenAI Chat Completions, so the address ends in `/v1`
 * and Portkey picks the provider from the model's slug (`@slug/model`), not from a header.
 */
export function copilotGatewayEnv(gateway: GatewayConfig): Record<string, string> {
  const key = oneLine("API key", gateway.apiKey);
  const slug = gateway.providerSlug?.trim();
  const model = gateway.model?.trim();
  const named = model && slug && !model.startsWith("@") ? `${slug}/${model}` : model;
  return {
    COPILOT_PROVIDER_BASE_URL: gatewayV1(gateway.url),
    COPILOT_PROVIDER_API_KEY: key,
    ...(named ? { COPILOT_MODEL: oneLine("model", named) } : {}),
  };
}
