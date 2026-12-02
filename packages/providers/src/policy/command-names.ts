import { binName, unwrap } from "./command-words";
import { dropAssignments } from "./ps-assignments";
import { parseShell, type ShellDialect, type SimpleCommand } from "./shell";

/**
 * What "Always allow this session" remembers for a command (§11.2): the commands a command line
 * runs, by name, so the same command with other arguments doesn't ask again. `Join-Path $PWD src`
 * and `Join-Path $PWD tests` are both `join-path`; `$p = Join-Path …; Get-Content $p` is
 * `get-content` and `join-path`. A tool whose first argument says what it does (`git status`,
 * `pnpm test`) is named with it, so allowing `git status` never allows `git push`.
 *
 * Only for a command the classifier found ordinary: a risky one (outside the worktree, a delete,
 * credentials) is still remembered exactly as approved. Null when a command line can't be named
 * safely: a program run through a variable or an expression (`& $tool`, `[IO.File]::…`), an
 * unclosed block, or nothing to run.
 */

/** Tools whose first argument is the command they run, named together with it. */
const SUBCOMMAND_TOOLS = new Set([
  "git",
  "gh",
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "npx",
  "pnpx",
  "bunx",
  "deno",
  "cargo",
  "go",
  "dotnet",
  "docker",
  "podman",
  "kubectl",
  "helm",
  "terraform",
  "pip",
  "pip3",
  "uv",
  "poetry",
  "mvn",
  "gradle",
  "gradlew",
  "make",
  "corepack",
  "winget",
  "choco",
  "brew",
  "apt",
  "apt-get",
]);

/** A command word that is not a program's name: a variable, an expression, a call operator. */
const NOT_A_NAME = /^[$&.([{@"']|::/;

function nameOf(cmd: SimpleCommand): string | null | undefined {
  const copy: SimpleCommand = { ...cmd, words: [...cmd.words] };
  dropAssignments(copy);
  const { tokens } = unwrap(copy.words);
  const head = tokens[0];
  // Nothing runs (a bare assignment, an empty block).
  if (head === undefined || head === "=") return undefined;
  if (NOT_A_NAME.test(head) || head.includes("::")) return null;
  const name = binName(head);
  if (!name) return null;
  if (!SUBCOMMAND_TOOLS.has(name)) return name;
  // Its command comes first; an option before it may take a value (`pnpm --filter web test`),
  // so the command can't be told apart: remembered exactly instead.
  const sub = tokens[1];
  if (sub === undefined) return name;
  if (sub.startsWith("-")) return null;
  return `${name} ${sub.toLowerCase()}`;
}

function collect(list: readonly SimpleCommand[], into: Set<string>): boolean {
  for (const cmd of list) {
    if (cmd.unparsed) return false;
    const name = nameOf(cmd);
    if (name === null) return false;
    if (name) into.add(name);
    for (const inner of [...cmd.nested, ...(cmd.blocks ?? [])]) {
      if (!collect(inner, into)) return false;
    }
  }
  return true;
}

/** The commands `command` runs, by name and sorted; null when one can't be named. */
export function commandNames(command: string, shell: ShellDialect = "auto"): string[] | null {
  const names = new Set<string>();
  if (!collect(parseShell(command, shell), names) || names.size === 0) return null;
  return [...names].sort();
}

/**
 * The commands "Always allow this session" approved, by name and folder (`commandNames`): an
 * ordinary command line whose every command was approved in the same folder runs without asking.
 */
export class SessionCommands {
  private readonly names = new Set<string>();

  constructor(private readonly shell: ShellDialect = "auto") {}

  /** Remember the commands of an ordinary command line approved in `dir`. */
  remember(command: string, dir: string): void {
    for (const name of commandNames(command, this.shell) ?? []) this.names.add(`${dir}\n${name}`);
  }

  /** True when every command `command` runs was approved in `dir`. */
  covers(command: string, dir: string): boolean {
    const names = commandNames(command, this.shell);
    return names?.every((name) => this.names.has(`${dir}\n${name}`)) ?? false;
  }

  clear(): void {
    this.names.clear();
  }
}
