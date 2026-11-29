import { Settings } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { gatewayProblem, resolveGateway } from "../src/services/gateway";
import { MemorySecretStore } from "../src/services/secrets";

const caps = { gateway: true } as never;
const providers = [
  { id: "claude", capabilities: caps },
  { id: "copilot", capabilities: caps },
  { id: "other", capabilities: {} as never },
];

const settings = (gateway: Partial<Settings["gateway"]> = {}) =>
  Settings.parse({ gateway }).gateway;

async function keyed(value?: string) {
  const secrets = new MemorySecretStore();
  if (value) await secrets.set("gateway.apiKey", value);
  return secrets;
}

describe("the model gateway in settings", () => {
  it("is off by default, so nothing changes without one", () => {
    expect(Settings.parse({}).gateway).toEqual({
      enabled: false,
      kind: "portkey",
      url: "",
      providerSlug: "",
      model: "",
    });
  });

  it("accepts an address with or without /v1, and refuses anything else", () => {
    expect(settings({ url: " https://gw.corp.example/v1 " }).url).toBe(
      "https://gw.corp.example/v1",
    );
    expect(settings({ url: "" }).url).toBe("");
    expect(Settings.safeParse({ gateway: { url: "gw.corp.example" } }).success).toBe(false);
    expect(Settings.safeParse({ gateway: { url: "javascript:alert(1)" } }).success).toBe(false);
    expect(Settings.safeParse({ gateway: { providerSlug: "@a\nx-evil: 1" } }).success).toBe(false);
    expect(Settings.safeParse({ gateway: { kind: "other" } }).success).toBe(false);
  });

  it("keeps the API key out of the settings file shape", () => {
    expect(Object.keys(settings({ enabled: true }))).not.toContain("apiKey");
  });
});

describe("which sessions get the gateway", () => {
  const resolve = async (id: string, gateway: Partial<Settings["gateway"]>, key?: string) =>
    resolveGateway(id, {
      settings: () => settings(gateway),
      secrets: await keyed(key),
      providers: () => providers,
    });

  const on = { enabled: true, url: "https://gw.corp.example" };

  it("sends the settings and the key to a provider that can use a gateway", async () => {
    expect(
      await resolve("claude", { ...on, providerSlug: "@anthropic-prod", model: "m" }, "pk-1"),
    ).toEqual({
      kind: "portkey",
      url: "https://gw.corp.example",
      apiKey: "pk-1",
      providerSlug: "@anthropic-prod",
      model: "m",
    });
    expect(await resolve("copilot", on, "pk-1")).toEqual({
      kind: "portkey",
      url: "https://gw.corp.example",
      apiKey: "pk-1",
    });
  });

  it("sends nothing when it is off, half set up, or the provider can't use one", async () => {
    expect(await resolve("claude", { ...on, enabled: false }, "pk-1")).toBeUndefined();
    expect(await resolve("claude", { enabled: true, url: "" }, "pk-1")).toBeUndefined();
    expect(await resolve("claude", on)).toBeUndefined();
    expect(await resolve("other", on, "pk-1")).toBeUndefined();
    expect(await resolve("unknown", on, "pk-1")).toBeUndefined();
    expect(await resolve("claude", {}, "pk-1")).toBeUndefined();
  });

  it("explains what is missing in Settings", () => {
    expect(gatewayProblem(settings(), false)).toBeNull();
    expect(gatewayProblem(settings({ enabled: true }), true)).toMatch(/address/);
    expect(gatewayProblem(settings(on), false)).toMatch(/API key/);
    expect(gatewayProblem(settings(on), true)).toBeNull();
  });
});
