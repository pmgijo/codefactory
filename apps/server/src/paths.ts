import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/**
 * Resolve the data directory (§6): explicit value, then `CODEFACTORY_HOME`, then `~/.codefactory`.
 * Two copies can run side by side with different homes and ports.
 */
export function resolveHome(explicit?: string): string {
  const fromEnv = process.env.CODEFACTORY_HOME;
  if (explicit) return resolve(explicit);
  if (fromEnv) return resolve(fromEnv);
  return join(homedir(), ".codefactory");
}

/** Well-known paths inside the data directory. */
export function homePaths(home: string) {
  return {
    home,
    db: join(home, "codefactory.db"),
    settings: join(home, "settings.json"),
    token: join(home, "install-token"),
    serverLock: join(home, "server.json"),
    runnerDir: join(home, "runner"),
    runnerLock: join(home, "runner", "runner.json"),
    worktrees: join(home, "wt"),
    artifacts: join(home, "artifacts"),
    /** Attachments uploaded in the app, waiting for the message that sends them. */
    uploads: join(home, "uploads"),
    logs: join(home, "logs"),
    /** Page text and unchecked drafts of site imports of the context library (§12.7). */
    contextImports: join(home, "context-imports"),
    /** Source text of requirements briefs (§12.9). */
    requirements: join(home, "requirements"),
    /** Text of Product Studio's read sources: meetings, chats, mail, documents, links. */
    studioSources: join(home, "studio-sources"),
    /** Product Studio's working data, one file per project: runs, evidence, the current-state map. */
    studioWork: join(home, "studio-work"),
    /** Legacy repositories Product Studio cloned to map, by project. */
    studioLegacy: join(home, "studio-legacy"),
    /** Each project's eval runs (`services/evals`). */
    evals: join(home, "evals"),
    /** The orchestrator's working directory (§8.1). */
    orchestrator: join(home, "orchestrator"),
    /** Copies of config files taken before the editors overwrite them (§12.4). */
    backups: join(home, "backups"),
    /** Hooks switched off on the Agents page, until they are enabled again (§12.4). */
    disabledHooks: join(home, "agent-config", "disabled-hooks.json"),
    /** Dependencies installed on demand, e.g. Claude Code support (§14). */
    deps: join(home, "deps"),
  };
}
export type HomePaths = ReturnType<typeof homePaths>;

/** Create the data directory layout if missing. */
export function ensureHome(home: string): HomePaths {
  const paths = homePaths(home);
  for (const dir of [paths.home, paths.runnerDir, paths.worktrees, paths.artifacts, paths.logs]) {
    mkdirSync(dir, { recursive: true });
  }
  return paths;
}
