import { z } from "zod";

/**
 * A model gateway (§7.6): one company-run endpoint that agents call instead of their provider's
 * own API, so keys, budgets and logs live in one place. Optional and off by default; with no
 * gateway configured CodeFactory changes nothing about how agents start.
 *
 * Only Portkey is supported now. `kind` leaves room for others without changing settings files.
 */
export const GatewayKind = z.enum(["portkey"]);
export type GatewayKind = z.infer<typeof GatewayKind>;

/** A single line: values go into headers, so a line break could add headers of its own. */
const OneLine = z
  .string()
  .trim()
  .max(200)
  .regex(/^[^\r\n]*$/, { message: "Use a single line" });

/** An http(s) address, or empty when none is set. */
const GatewayUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => value === "" || /^https?:\/\/[^\s/]+/i.test(value), {
    message: "Enter an address that starts with http:// or https://",
  });

/**
 * `settings.gateway`: where the gateway is and how to address it. The API key is not here: it
 * lives in the OS keychain (`SecretKey` `gateway.apiKey`).
 */
export const GatewaySettings = z.object({
  /** Route supported agents through the gateway. Needs `url` and the API key. */
  enabled: z.boolean().default(false),
  kind: GatewayKind.default("portkey"),
  /**
   * The gateway's base address, such as `https://api.portkey.ai` or a company-hosted one. A
   * trailing `/v1` is accepted: each agent gets the form it needs.
   */
  url: GatewayUrl.default(""),
  /**
   * Portkey's provider slug (for example `@anthropic-prod`), which says whose models and keys
   * the gateway uses. Empty: the gateway's default for the API key.
   */
  providerSlug: OneLine.default(""),
  /**
   * The model the gateway should serve when a session picks none, as the gateway names it.
   * Gateways need an explicit model for some agents; empty leaves each agent's own default.
   */
  model: OneLine.default(""),
});
export type GatewaySettings = z.infer<typeof GatewaySettings>;

/**
 * What a session or a utility call carries to its agent when a gateway is on
 * (`SessionOptions.gateway`): the settings plus the key read from the keychain. It crosses only
 * the loopback runner link, and each adapter turns it into its agent's own variables. Never
 * stored, logged or written into transcripts.
 */
export const GatewayConfig = z.object({
  kind: GatewayKind,
  url: z.string().min(1),
  apiKey: z.string().min(1),
  providerSlug: OneLine.optional(),
  model: OneLine.optional(),
  /**
   * Claude Code's own variables for this gateway, used as they are instead of the ones built from
   * the fields above: a Docker sandbox session whose gateway was found in the user's Claude Code
   * settings on the server's machine (`sandbox-agents.ts`). Only model-routing variables.
   */
  claudeEnv: z.record(z.string(), z.string()).optional(),
});
export type GatewayConfig = z.infer<typeof GatewayConfig>;
