import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { AcpCliAdapter, type AcpCliAdapterOptions, type CliLogin } from "../acp/cli-adapter";

export const CLINE_PROVIDER_ID = "cline";
export const CLINE_INSTALL_COMMAND = "npm install -g cline";
export const CLINE_LOGIN_COMMAND = "cline auth";

/**
 * Cline's login from its own data folder (`~/.cline/data`). Only whether it holds saved provider
 * credentials is checked (the file's size), never what they are.
 */
export function readClineLogin(env: NodeJS.ProcessEnv = process.env, home = homedir()): CliLogin {
  const dir = env.CLINE_DIR?.trim() || path.join(home, ".cline", "data");
  const secrets = path.join(dir, "secrets.json");
  try {
    if (existsSync(secrets) && statSync(secrets).size > 2) {
      return { loggedIn: true, authMethod: "cline", account: null };
    }
    return { loggedIn: false, authMethod: null, account: null };
  } catch {
    return {
      loggedIn: null,
      authMethod: null,
      account: null,
      note: "its data folder is unreadable",
    };
  }
}

/** Cline through its ACP server (`cline --acp`), one process per session. */
export class ClineAdapter extends AcpCliAdapter {
  constructor(options: AcpCliAdapterOptions = {}) {
    super(
      {
        id: CLINE_PROVIDER_ID,
        displayName: "Cline",
        binary: "cline",
        acpArgs: ["--acp"],
        installCommand: CLINE_INSTALL_COMMAND,
        upgradeCommand: "npm install -g cline@latest",
        loginCommand: CLINE_LOGIN_COMMAND,
        readLogin: (env) => readClineLogin(env),
        modes: { agent: "act", plan: "plan" },
        capabilities: { planMode: true },
      },
      options,
    );
  }
}
