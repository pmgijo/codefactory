import { describe, expect, it } from "vitest";
import { countAgentProcesses } from "../src/process/agent-count";
import type { ProcessRow } from "../src/process/inside";

const row = (pid: number, ppid: number, exe: string, commandLine = exe): ProcessRow => ({
  pid,
  ppid,
  exe,
  commandLine,
  cwd: null,
  startedAt: null,
});

describe("counting agent processes for the hourly log", () => {
  it("counts Claude and Copilot CLIs, and which ones the runner started", () => {
    const rows = [
      row(10, 1, "C:\\node\\node.exe", "node C:\\dev\\runner.js"),
      row(11, 10, "C:\\Users\\me\\.local\\bin\\claude.exe"),
      row(
        12,
        10,
        "C:\\node\\node.exe",
        "node C:\\npm\\node_modules\\@github\\copilot\\index.js --acp",
      ),
      row(13, 1, "C:\\npm\\copilot.exe"),
      row(14, 1, "/usr/bin/node", "node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js"),
      row(15, 11, "C:\\node\\node.exe", "node C:\\mcp\\server.js --claude"),
    ];
    expect(countAgentProcesses(rows, 10)).toEqual({ claude: 2, copilot: 2, ours: 2 });
  });
});
