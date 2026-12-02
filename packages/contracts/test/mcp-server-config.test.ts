import { describe, expect, it } from "vitest";
import { McpServerConfig } from "../src";

describe("McpServerConfig", () => {
  it("round-trips CodeFactory's server with the names of its tools", () => {
    const server = {
      transport: "http",
      name: "codefactory",
      url: "http://127.0.0.1:4318/mcp",
      trusted: true,
      tools: ["get_overview", "list_projects"],
    };
    expect(McpServerConfig.parse(JSON.parse(JSON.stringify(server)))).toEqual(server);
    expect(() => McpServerConfig.parse({ ...server, tools: [""] })).toThrow();
  });
});
