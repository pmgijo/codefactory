import { SOURCE_VERSION } from "@codefactory/contracts";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { JiraOAuth } from "./oauth";
import { argsFor, toolPayload } from "./parse";

/**
 * CodeFactory's own connection to Atlassian's MCP server (`docs/jira-issue-source.md`): the server
 * is the MCP client here, signed in through `JiraOAuth`. Tool arguments are fitted to each tool's
 * input schema as the server lists it, since Atlassian documents the tools' names, not their
 * parameters.
 */

/** Signing in (again) is needed before Jira can be read. */
export class JiraSignInNeeded extends Error {
  constructor(message = "Sign in to Atlassian again") {
    super(message);
    this.name = "JiraSignInNeeded";
  }
}

/** Atlassian's MCP server doesn't list this tool for the sign-in (it may have been renamed). */
export class JiraToolMissing extends Error {
  constructor(
    readonly tool: string,
    readonly offered: readonly string[],
  ) {
    super(
      `Atlassian's MCP server doesn't offer ${tool} to this sign-in, which can use: ${[...offered].sort().join(", ") || "nothing"}. Signing in to Atlassian again (Settings > Jira) and allowing what it asks may add it; if it doesn't, an Atlassian admin may have limited the Atlassian MCP server for your organisation.`,
    );
    this.name = "JiraToolMissing";
  }
}

/** What the Jira service needs from the connection; tests script it. */
export interface JiraMcp {
  /** Call a tool with the arguments CodeFactory would send, fitted to its schema. */
  call(tool: string, wanted: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

export class AtlassianMcp implements JiraMcp {
  private client: Client | null = null;
  private schemas = new Map<string, { properties?: Record<string, unknown> }>();

  constructor(
    private readonly url: string,
    private readonly oauth: JiraOAuth,
  ) {}

  private async connect(): Promise<Client> {
    if (this.client) return this.client;
    const client = new Client({ name: "codefactory", version: SOURCE_VERSION });
    // By default Atlassian lists only its few primary tools; `tools=all` lists every tool the
    // sign-in may use (a task's moves are not primary). The sign-in itself is unchanged.
    const url = new URL(this.url);
    url.searchParams.set("tools", "all");
    const transport = new StreamableHTTPClientTransport(url, { authProvider: this.oauth });
    try {
      await client.connect(transport);
      const schemas = new Map<string, { properties?: Record<string, unknown> }>();
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined);
        for (const t of page.tools) schemas.set(t.name, t.inputSchema);
        cursor = page.nextCursor;
      } while (cursor);
      this.schemas = schemas;
    } catch (error) {
      await client.close().catch(() => undefined);
      if (error instanceof UnauthorizedError) throw new JiraSignInNeeded();
      throw error;
    }
    this.client = client;
    return client;
  }

  async call(tool: string, wanted: Record<string, unknown>): Promise<unknown> {
    const client = await this.connect();
    if (!this.schemas.has(tool)) {
      throw new JiraToolMissing(tool, [...this.schemas.keys()]);
    }
    try {
      const result = await client.callTool({
        name: tool,
        arguments: argsFor(this.schemas.get(tool), wanted),
      });
      const payload = toolPayload(result);
      if (result.isError) {
        const text = typeof payload === "string" ? payload : JSON.stringify(payload ?? "");
        throw new Error(`${tool} failed: ${text.slice(0, 300)}`);
      }
      return payload;
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        await this.close();
        throw new JiraSignInNeeded();
      }
      throw error;
    }
  }

  async close(): Promise<void> {
    const client = this.client;
    this.client = null;
    await client?.close().catch(() => undefined);
  }
}
