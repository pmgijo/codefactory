import { describe, expect, it } from "vitest";
import { commandNames } from "../src/policy/command-names";

/** What "Always allow this session" remembers for a command line (§11.2). */
describe("commandNames", () => {
  it("names each command a line runs, PowerShell's in any case", () => {
    expect(commandNames('Join-Path $PWD "src"', "powershell")).toEqual(["join-path"]);
    expect(commandNames('$p = Join-Path $PWD "src"; Get-Content $p', "powershell")).toEqual([
      "get-content",
      "join-path",
    ]);
    expect(commandNames('Get-Content (Join-Path $PWD "a.json")', "powershell")).toEqual([
      "get-content",
      "join-path",
    ]);
    expect(commandNames("Get-ChildItem src | Select-Object -First 5", "powershell")).toEqual([
      "get-childitem",
      "select-object",
    ]);
    expect(commandNames("C:\\tools\\rg.exe foo", "powershell")).toEqual(["rg"]);
  });

  it("names a tool with its subcommand, and wrappers and assignments by what they run", () => {
    expect(commandNames("git status && git push", "posix")).toEqual(["git push", "git status"]);
    expect(commandNames("sudo rm -rf build", "posix")).toEqual(["rm"]);
    expect(commandNames("FOO=1 node x.js", "posix")).toEqual(["node"]);
    expect(commandNames("cat $(ls)", "posix")).toEqual(["cat", "ls"]);
  });

  it("can't name a program run through a variable or an expression, or behind an option", () => {
    expect(commandNames("& $tool run", "powershell")).toBeNull();
    expect(commandNames('[System.IO.Path]::Combine($PWD, "src")', "powershell")).toBeNull();
    expect(commandNames("pnpm --filter web test", "posix")).toBeNull();
    expect(commandNames("", "posix")).toBeNull();
  });
});
