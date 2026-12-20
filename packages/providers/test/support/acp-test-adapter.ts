import { AcpCliAdapter, type AcpCliAdapterOptions } from "../../src/acp/cli-adapter";

/**
 * A generic ACP agent for tests: what a second ACP CLI looks like to CodeFactory, with plan
 * mode, no gateway, and whatever MCP support the fake agent reports (`FAKE_ACP_MCP_HTTP=0`
 * makes it one without HTTP MCP, which CodeFactory reaches through its stdio bridge).
 */
export class TestAcpAdapter extends AcpCliAdapter {
  constructor(options: AcpCliAdapterOptions = {}) {
    super(
      {
        id: "acp-test",
        displayName: "ACP test agent",
        binary: "acp-test-agent",
        acpArgs: ["--acp"],
        installCommand: "npm install -g acp-test-agent",
        upgradeCommand: "npm install -g acp-test-agent@latest",
        loginCommand: "acp-test-agent auth",
        readLogin: () => ({ loggedIn: true, authMethod: null, account: null }),
        modes: { agent: "act", plan: "plan" },
        capabilities: { planMode: true },
      },
      options,
    );
  }
}
