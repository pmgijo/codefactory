import { describe, expect, it } from "vitest";
import { ClaudePolicy } from "../src/claude/permissions";
import { assessClaudeTool } from "../src/claude/tools";
import { classifyCommand, classifyRead, type RiskContext } from "../src/policy/risk";

/**
 * CodeFactory's whole home is off limits to agents (#320), not only its credential files: the
 * SQLite database (and its `-wal`/`-shm` files) holds other sessions' transcripts, inbox items
 * and MCP token hashes; settings, logs and backups hold the rest. Reading, listing, copying or
 * searching anything there asks at every level, Full included. CodeFactory state reaches agents
 * through its MCP tools instead. The one exception is the session's own worktree under
 * `<home>/wt/`: another session's worktree asks.
 */
const posix: RiskContext = {
  cwd: "/home/me/.codefactory/wt/repo/abc123",
  platform: "linux",
  home: "/home/me",
  tempRoots: ["/tmp"],
  codefactoryHome: "/home/me/.codefactory",
};
const win: RiskContext = {
  cwd: "C:\\Users\\me\\.codefactory\\wt\\repo\\abc123",
  platform: "win32",
  home: "C:\\Users\\me",
  tempRoots: ["C:\\Users\\me\\AppData\\Local\\Temp"],
  codefactoryHome: "C:\\Users\\me\\.codefactory",
};
/** A custom `CODEFACTORY_HOME` outside the user's home folder. */
const custom: RiskContext = {
  cwd: "/data/codefactory-dev/wt/repo/abc123",
  platform: "linux",
  home: "/home/me",
  tempRoots: ["/tmp"],
  codefactoryHome: "/data/codefactory-dev",
};

const guarded = (command: string, ctx: RiskContext) => {
  const r = classifyCommand(command, ctx);
  return r.risky && r.codefactory === true;
};

/** Reads, listings, searches and copies of the database and the runner's folder. */
const POSIX_READS = [
  "cat ~/.codefactory/codefactory.db",
  "cat /home/me/.codefactory/codefactory.db-wal",
  "head -c 100 $CODEFACTORY_HOME/codefactory.db-shm",
  'sqlite3 ~/.codefactory/codefactory.db "select * from events"',
  "sqlite3 -readonly $CODEFACTORY_HOME/codefactory.db .tables",
  "ls ~/.codefactory",
  "ls -la $CODEFACTORY_HOME/runner",
  "ls /home/me/.codefactory/runner/",
  "cat ~/.codefactory/runner/runner.log",
  "cat ~/.codefactory/runner/*",
  "rg token ~/.codefactory/runner",
  "rg factory_report_findings ~/.codefactory/codefactory.db",
  "grep -a findings ~/.codefactory/codefactory.db",
  "cp ~/.codefactory/codefactory.db /tmp/db",
  "cp -r $CODEFACTORY_HOME/runner /tmp/r",
  "cat ~/.codefactory/settings.json",
  "cat ~/.codefactory/logs/server.log",
  "tail -f ~/.codefactory/logs/server.log",
  "ls ~/.codefactory/backups",
  "cd ~/.codefactory && sqlite3 codefactory.db .dump",
  "cd ~/.codefactory && ls",
  "python3 -c 'print(1)' ~/.codefactory/codefactory.db",
  "strings ~/.codefactory/codefactory.db",
  "xxd ~/.codefactory/codefactory.db-wal",
  "find ~/.codefactory -name '*.db'",
];

describe("CodeFactory's whole home: the classifier (#320)", () => {
  it("reading, listing, searching or copying the database and the runner folder asks", () => {
    for (const cmd of POSIX_READS) {
      expect(guarded(cmd, posix), cmd).toBe(true);
    }
  });

  it("a custom CODEFACTORY_HOME is guarded the same way", () => {
    for (const cmd of [
      "cat /data/codefactory-dev/codefactory.db",
      "sqlite3 /data/codefactory-dev/codefactory.db .tables",
      "ls /data/codefactory-dev",
      "ls $CODEFACTORY_HOME/runner",
      "cp /data/codefactory-dev/codefactory.db-wal /tmp/x",
      "rg x /data/codefactory-dev/runner",
    ]) {
      expect(guarded(cmd, custom), cmd).toBe(true);
    }
  });

  it("PowerShell and cmd reads of the database and the runner folder ask", () => {
    for (const cmd of [
      "Get-Content $env:CODEFACTORY_HOME\\codefactory.db",
      "Get-Content C:\\Users\\me\\.codefactory\\codefactory.db-wal",
      "sqlite3 C:\\Users\\me\\.codefactory\\codefactory.db .tables",
      "Get-ChildItem $env:CODEFACTORY_HOME",
      "Get-ChildItem C:\\Users\\me\\.codefactory\\runner",
      "dir %USERPROFILE%\\.codefactory",
      "type %CODEFACTORY_HOME%\\settings.json",
      "Copy-Item $env:CODEFACTORY_HOME\\codefactory.db $env:TEMP\\db",
      "Select-String -Pattern findings -Path C:\\Users\\me\\.codefactory\\codefactory.db",
    ]) {
      expect(guarded(cmd, win), cmd).toBe(true);
    }
  });

  it("Claude's Read, Grep and Glob of the home ask", () => {
    for (const file_path of [
      "/home/me/.codefactory/codefactory.db",
      "/home/me/.codefactory/codefactory.db-wal",
      "/home/me/.codefactory/settings.json",
      "/home/me/.codefactory/logs/server.log",
      "/home/me/.codefactory/runner/runner.log",
      "~/.codefactory/backups/settings.json",
    ]) {
      expect(assessClaudeTool("Read", { file_path }, posix), file_path).toMatchObject({
        risky: true,
        codefactory: true,
      });
      expect(classifyRead(file_path, posix), file_path).toMatchObject({ codefactory: true });
    }
    for (const input of [
      { pattern: "findings", path: "/home/me/.codefactory/logs" },
      { pattern: "findings", path: "/home/me/.codefactory/codefactory.db" },
    ]) {
      expect(assessClaudeTool("Grep", input, posix), JSON.stringify(input)).toMatchObject({
        codefactory: true,
      });
    }
    for (const input of [
      { path: "/home/me/.codefactory", pattern: "*.db" },
      { path: "/home/me/.codefactory", pattern: "logs/*.log" },
      { path: "/home/me/.codefactory", pattern: "**/*.log" },
      { pattern: "/home/me/.codefactory/runner/*" },
    ]) {
      expect(assessClaudeTool("Glob", input, posix), JSON.stringify(input)).toMatchObject({
        codefactory: true,
      });
    }
  });

  it("the session's own worktree under the home stays readable", () => {
    for (const cmd of [
      "cat /home/me/.codefactory/wt/repo/abc123/src/a.ts",
      "cat src/a.ts",
      "ls",
      "ls /home/me/.codefactory/wt/repo/abc123",
      "rg token .",
      "rg token /home/me/.codefactory/wt/repo/abc123",
      "cp src/a.ts /tmp/a.ts",
      "cat $CODEFACTORY_HOME/wt/repo/abc123/package.json",
      "cd ~/.codefactory/wt/repo/abc123 && pnpm build",
    ]) {
      expect(classifyCommand(cmd, posix), cmd).toEqual({ risky: false });
    }
    expect(
      assessClaudeTool(
        "Read",
        { file_path: "/home/me/.codefactory/wt/repo/abc123/src/a.ts" },
        posix,
      ),
    ).toEqual({ risky: false });
    expect(
      assessClaudeTool(
        "Glob",
        { path: "/home/me/.codefactory/wt/repo/abc123", pattern: "**/*" },
        posix,
      ),
    ).toEqual({ risky: false });
    expect(classifyCommand("Get-Content src\\a.ts", win)).toEqual({ risky: false });
    expect(
      classifyCommand("Get-Content C:\\Users\\me\\.codefactory\\wt\\repo\\abc123\\src\\a.ts", win),
    ).toEqual({ risky: false });
  });

  it("another session's worktree under the home asks", () => {
    for (const cmd of [
      "cat /home/me/.codefactory/wt/repo/zzz999/src/a.ts",
      "cat ../zzz999/src/a.ts",
      "ls ~/.codefactory/wt/repo",
      "ls ~/.codefactory/wt/other/def456",
      "rg token ~/.codefactory/wt",
    ]) {
      expect(guarded(cmd, posix), cmd).toBe(true);
    }
    expect(
      assessClaudeTool(
        "Read",
        { file_path: "/home/me/.codefactory/wt/repo/zzz999/src/a.ts" },
        posix,
      ),
    ).toMatchObject({ codefactory: true });
    expect(
      guarded("Get-Content C:\\Users\\me\\.codefactory\\wt\\repo\\zzz999\\src\\a.ts", win),
    ).toBe(true);
  });

  it("leaves the rest of the machine alone", () => {
    for (const cmd of ["cat ~/notes.txt", "ls ~", "ls /home/me/projects", "cat /etc/hosts"]) {
      expect(classifyCommand(cmd, posix), cmd).toEqual({ risky: false });
    }
    // Without the session's home the rule is off.
    const { codefactoryHome: _, ...noHome } = posix;
    expect(classifyRead("/home/me/.codefactory/codefactory.db", noHome)).toEqual({ risky: false });
  });
});

describe("CodeFactory's whole home: every level (#320)", () => {
  it("Claude asks under Auto and Full, and refuses at Read-only", () => {
    for (const level of ["auto", "full"] as const) {
      const p = new ClaudePolicy(level, posix);
      for (const command of POSIX_READS) {
        expect(p.gate("Bash", { command }), `${level}: ${command}`).toMatchObject({ ask: true });
      }
      expect(
        p.gate("Read", { file_path: "/home/me/.codefactory/codefactory.db" }),
        level,
      ).toMatchObject({
        ask: true,
      });
      expect(p.gate("Bash", { command: "cat src/a.ts" }), level).toMatchObject({ ask: false });
      expect(
        p.gate("Bash", { command: "cat /home/me/.codefactory/wt/repo/zzz999/src/a.ts" }),
        level,
      ).toMatchObject({ ask: true });
    }
    const readOnly = new ClaudePolicy("read_only", posix);
    expect(
      readOnly.denial("Bash", { command: "sqlite3 ~/.codefactory/codefactory.db .tables" }),
    ).toMatch(/off limits/);
    expect(readOnly.denial("Read", { file_path: "src/a.ts" })).toBeUndefined();
  });
});
