import type { SetupToolId } from "@codefactory/contracts";
import {
  type CliLogin,
  isCopilotInstallerShim,
  readClineLogin,
  readCopilotLogin,
} from "@codefactory/providers";
import { base, type CheckEnv, type CheckResult, installFix } from "./check-base";
import { loginFix, lookupTool } from "./tool-lookup";

/** One agent CLI that serves ACP: what its setup row says in each state. */
interface AcpCliCheck {
  id: Extract<SetupToolId, "copilot" | "cline">;
  /** The program looked up on PATH and in the usual install folders. */
  binary: string;
  name: string;
  read(env: NodeJS.ProcessEnv, home: string | undefined): CliLogin;
  /** Copies at these paths are installer shims, not the CLI: never a broken install. */
  ignoreBroken?: (file: string) => boolean;
}

/**
 * A working copy of the CLI (PATH, then the usual install folders), then its login read from its
 * own files and the environment (§14). Credentials are never read; sign-in runs in the setup
 * terminal.
 */
async function checkAcpCli(
  spec: AcpCliCheck,
  { locate, shell, platform, userHome, env }: CheckEnv,
): Promise<CheckResult> {
  const { ignoreBroken } = spec;
  const filtered: typeof locate = async (name, opts) => {
    const lookup = await locate(name, opts);
    return ignoreBroken
      ? { ...lookup, broken: lookup.broken.filter((b) => !ignoreBroken(b.path)) }
      : lookup;
  };
  const tool = await lookupTool(filtered, spec.binary, base(spec.id), {
    message: `${spec.name} isn't installed on this computer yet`,
    fix: installFix(spec.id, platform),
  });
  if (!tool.found) return tool.result;
  const installed = {
    ...base(spec.id),
    ...tool.extra,
    installed: true,
    version: tool.version,
    executablePath: tool.path,
  };
  const login = loginFix(spec.id, shell, tool.path);
  const auth = spec.read(env ?? process.env, userHome);
  if (auth.loggedIn === null) {
    return {
      ...installed,
      state: "warning",
      message: `Couldn't tell whether you're signed in to ${spec.name}`,
      ...(auth.note ? { detail: auth.note } : {}),
      fix: login,
    };
  }
  if (!auth.loggedIn) {
    return {
      ...installed,
      loggedIn: false,
      state: "missing",
      message: `You're not signed in to ${spec.name} yet`,
      fix: login,
    };
  }
  return {
    ...installed,
    loggedIn: true,
    authMethod: auth.authMethod,
    account: auth.account,
    state: "ok",
    message: "Signed in",
  };
}

export function checkCopilot(env: CheckEnv): Promise<CheckResult> {
  return checkAcpCli(
    {
      id: "copilot",
      binary: "copilot",
      name: "GitHub Copilot",
      read: (e, home) => readCopilotLogin(e, home),
      ignoreBroken: isCopilotInstallerShim,
    },
    env,
  );
}

export function checkCline(env: CheckEnv): Promise<CheckResult> {
  return checkAcpCli(
    {
      id: "cline",
      binary: "cline",
      name: "Cline",
      read: (e, home) => readClineLogin(e, home),
    },
    env,
  );
}
