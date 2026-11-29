import type { McpServerConfig } from "@codefactory/contracts";
import { stdioBridge } from "./mcp-bridge";
import type {
  AcpConfigOption,
  AcpConfigValue,
  AcpInitializeResult,
  AcpMcpServer,
  AcpSessionSetup,
} from "./protocol";

/**
 * What the agent said it supports in `initialize`: images, `session/load`, HTTP MCP servers,
 * and subagents as child sessions (only reported to clients that opted in).
 */
export function agentCan(
  info: AcpInitializeResult,
  what: "images" | "load" | "http" | "subagents",
): boolean {
  const caps = info.agentCapabilities;
  if (what === "images") return caps?.promptCapabilities?.image === true;
  if (what === "load") return caps?.loadSession === true;
  if (what === "subagents") {
    const flag = caps?.sessionCapabilities?.subagents;
    return flag === true || (typeof flag === "object" && flag !== null);
  }
  return caps?.mcpCapabilities?.http === true;
}

/**
 * CodeFactory's MCP servers in ACP's shape. HTTP servers (CodeFactory's own proxy among them) go as
 * they are to agents that report `mcpCapabilities.http`, and through a stdio bridge to the
 * others (every ACP agent takes stdio servers), so no session goes without CodeFactory's tools.
 */
export function acpMcpServers(servers: readonly McpServerConfig[], http: boolean): AcpMcpServer[] {
  const out: AcpMcpServer[] = [];
  for (const server of servers) {
    if (server.transport === "http") {
      if (!http) {
        out.push(stdioBridge(server));
        continue;
      }
      out.push({
        type: "http",
        name: server.name,
        url: server.url,
        headers: Object.entries(server.headers ?? {}).map(([name, value]) => ({ name, value })),
      });
      continue;
    }
    out.push({
      name: server.name,
      command: server.command,
      args: [...server.args],
      env: Object.entries(server.env ?? {}).map(([name, value]) => ({ name, value })),
    });
  }
  return out;
}

/** A config option's id (`id` in protocol version 1, `configId` later). */
export function optionId(option: AcpConfigOption): string | undefined {
  const id = option.id ?? option.configId;
  return typeof id === "string" && id ? id : undefined;
}

/** A `select` option's values, groups flattened. */
export function optionValues(option: AcpConfigOption): AcpConfigValue[] {
  const out: AcpConfigValue[] = [];
  for (const entry of option.options ?? []) {
    if (entry && typeof (entry as AcpConfigValue).value === "string") {
      out.push(entry as AcpConfigValue);
      continue;
    }
    const nested = (entry as { options?: AcpConfigValue[] }).options;
    if (Array.isArray(nested)) {
      for (const v of nested) if (v && typeof v.value === "string") out.push(v);
    }
  }
  return out;
}

/** The config option of a category (`mode`, `model`), matched by category, then by id. */
export function findOption(
  options: readonly AcpConfigOption[] | null | undefined,
  category: string,
): AcpConfigOption | undefined {
  const list = options ?? [];
  return list.find((o) => o.category === category) ?? list.find((o) => optionId(o) === category);
}

/** A model the agent offers, as it reports it. */
export interface AcpModel {
  id: string;
  name?: string;
  description?: string;
}

/** The agent's models and the current one: its `model` config option, else its model list. */
export function modelsOf(
  setup: Pick<AcpSessionSetup, "configOptions" | "models">,
): { current?: string; models: AcpModel[] } | undefined {
  const option = findOption(setup.configOptions, "model");
  if (option) {
    const models = optionValues(option).map((v) => ({
      id: v.value,
      ...(v.name ? { name: v.name } : {}),
      ...(v.description ? { description: v.description } : {}),
    }));
    const current = typeof option.currentValue === "string" ? option.currentValue : undefined;
    return { ...(current ? { current } : {}), models };
  }
  const list = setup.models?.availableModels;
  if (!Array.isArray(list)) return undefined;
  const models = list
    .filter((m) => typeof m?.modelId === "string" && m.modelId)
    .map((m) => ({
      id: m.modelId,
      ...(m.name ? { name: m.name } : {}),
      ...(m.description ? { description: m.description } : {}),
    }));
  const current = setup.models?.currentModelId;
  return { ...(current ? { current } : {}), models };
}

/** The mode ids the agent offers: its `mode` config option, else its modes. */
export function modeIds(setup: Pick<AcpSessionSetup, "configOptions" | "modes">): string[] {
  const option = findOption(setup.configOptions, "mode");
  if (option) return optionValues(option).map((v) => v.value);
  return (setup.modes?.availableModes ?? []).map((m) => m.id).filter(Boolean);
}
