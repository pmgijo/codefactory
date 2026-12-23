import { type ProcessRow, programPath, withDescendants } from "./inside";

/** A Claude Code or GitHub Copilot CLI process: its own binary, or Node running its package. */
const AGENT_PROGRAMS: Array<{ name: "claude" | "copilot"; bin: RegExp; pkg: RegExp }> = [
  { name: "claude", bin: /^claude(\.exe)?$/i, pkg: /[\\/]@anthropic-ai[\\/]claude-code[\\/]/i },
  { name: "copilot", bin: /^copilot(\.exe)?$/i, pkg: /[\\/]@github[\\/]copilot[\\/]/i },
];

export interface AgentProcessCount {
  claude: number;
  copilot: number;
  /** Of those, how many this runner started (its descendants). */
  ours: number;
}

/**
 * The Claude Code and Copilot CLI processes on the machine, and how many are this runner's, for
 * the hourly log: a count that keeps rising points to agents that were never closed. Command
 * lines are only matched, never logged.
 */
export function countAgentProcesses(
  rows: readonly ProcessRow[],
  runnerPid: number,
): AgentProcessCount {
  const mine = withDescendants([runnerPid], rows);
  const out: AgentProcessCount = { claude: 0, copilot: 0, ours: 0 };
  for (const row of rows) {
    const program = programPath(row) ?? "";
    const base = program.split(/[\\/]/).pop() ?? "";
    const line = row.commandLine ?? "";
    const agent = AGENT_PROGRAMS.find(
      (a) => a.bin.test(base) || (/^node(\.exe)?$/i.test(base) && a.pkg.test(line)),
    );
    if (!agent) continue;
    out[agent.name] += 1;
    if (mine.has(row.pid)) out.ours += 1;
  }
  return out;
}
