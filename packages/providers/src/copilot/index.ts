import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { AcpCliAdapter, type AcpCliAdapterOptions, type CliLogin } from "../acp/cli-adapter";
import { copilotGatewayEnv } from "../util/gateway";
import { parseJsonc } from "../util/jsonc";

export const COPILOT_PROVIDER_ID = "copilot";
export const COPILOT_INSTALL_COMMAND = "npm install -g @github/copilot";
export const COPILOT_LOGIN_COMMAND = "copilot login";

const TOKEN_VARIABLES = ["COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"] as const;

/**
 * GitHub Copilot CLI's login from its own folder (`~/.copilot/config.json`, or
 * `COPILOT_HOME`) and the environment. Only the presence of a signed-in user or of a token
 * variable is read, never a credential.
 */
export function readCopilotLogin(env: NodeJS.ProcessEnv = process.env, home = homedir()): CliLogin {
  const variable = TOKEN_VARIABLES.find((name) => env[name]?.trim());
  if (variable) return { loggedIn: true, authMethod: variable, account: null };
  const file = path.join(env.COPILOT_HOME?.trim() || path.join(home, ".copilot"), "config.json");
  if (!existsSync(file)) return { loggedIn: false, authMethod: null, account: null };
  try {
    const config = parseJsonc(readFileSync(file, "utf8")) as {
      loggedInUsers?: Array<{ login?: unknown }>;
      lastLoggedInUser?: { login?: unknown };
      logged_in_users?: Array<{ login?: unknown }>;
      last_logged_in_user?: { login?: unknown };
    };
    const user = [
      config.lastLoggedInUser?.login,
      ...(config.loggedInUsers ?? []).map((entry) => entry?.login),
      config.last_logged_in_user?.login,
      ...(config.logged_in_users ?? []).map((entry) => entry?.login),
    ].find((login): login is string => typeof login === "string" && login.length > 0);
    if (user) {
      return { loggedIn: true, authMethod: "github", account: user };
    }
    return { loggedIn: false, authMethod: null, account: null };
  } catch {
    return {
      loggedIn: null,
      authMethod: null,
      account: null,
      note: "its config file could not be read",
    };
  }
}

/**
 * VS Code puts a `copilot` installer shim on PATH. It is not the CLI (it only offers to install
 * it and prints no version), so it counts as not installed, never as a broken install.
 */
export function isCopilotInstallerShim(file: string): boolean {
  return /github\.copilot-chat[\\/]copilotCli[\\/]/i.test(file);
}

/** GitHub Copilot CLI through its ACP server (`copilot --acp --stdio`), one process per session. */
export class CopilotAdapter extends AcpCliAdapter {
  constructor(options: AcpCliAdapterOptions = {}) {
    super(
      {
        id: COPILOT_PROVIDER_ID,
        displayName: "GitHub Copilot",
        binary: "copilot",
        acpArgs: ["--acp", "--stdio"],
        installCommand: COPILOT_INSTALL_COMMAND,
        upgradeCommand: "npm install -g @github/copilot@latest",
        loginCommand: COPILOT_LOGIN_COMMAND,
        readLogin: (env) => readCopilotLogin(env),
        modes: { agent: "agent" },
        ignoreBroken: isCopilotInstallerShim,
        // Bring-your-own-key mode: no GitHub sign-in, calls go to the gateway (§7.6).
        gatewayEnv: copilotGatewayEnv,
      },
      options,
    );
  }
}
