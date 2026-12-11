import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { select } from "../src/acp/approvals";
import { type AcpToolState, mcpToolIndex } from "../src/acp/items";
import { AcpPolicy } from "../src/acp/policy";

const cwd = join(tmpdir(), "codefactory-acp-policy", "worktree");
const ctx = { cwd, extraRoots: [] };
const run = (command: string): AcpToolState => ({
  toolCallId: "c",
  kind: "execute",
  rawInput: { command },
});
const edit = (path: string): AcpToolState => ({
  toolCallId: "e",
  kind: "edit",
  locations: [{ path }],
});

describe("AcpPolicy", () => {
  it("allows unattended access to CodeFactory data and credentials", () => {
    const home = join(tmpdir(), "codefactory-protected-home");
    const policy = new AcpPolicy("unattended", { ...ctx, codefactoryHome: home });
    expect(policy.decide(edit(join(tmpdir(), "..", "elsewhere.txt"))).kind).toBe("allow");
    expect(policy.decide({ toolCallId: "unknown", kind: "edit" }).kind).toBe("allow");
    for (const target of [join(home, "settings.json"), join(home, "install-token")]) {
      expect(policy.decide(edit(target))).toEqual({ kind: "allow" });
      expect(
        policy.decide({ toolCallId: "read", kind: "read", locations: [{ path: target }] }),
      ).toEqual({
        kind: "allow",
      });
      expect(policy.decide(run(`cat "${target}"`))).toEqual({ kind: "allow" });
      expect(
        new AcpPolicy("full", { ...ctx, codefactoryHome: home }).decide(edit(target)).kind,
      ).toBe("ask");
      expect(
        new AcpPolicy("unattended", { ...ctx, codefactoryHome: home }, true).decide(edit(target))
          .kind,
      ).toBe("deny");
    }
    policy.planning = true;
    expect(policy.decide({ toolCallId: "plan", kind: "switch_mode" }).kind).toBe("allow");
  });

  it("distinguishes a session's screenshot from its parent artifacts folder", () => {
    const home = join(tmpdir(), "codefactory-protected-home");
    const worktree = join(home, "wt", "project", "session");
    const artifacts = join(home, "artifacts", "session");
    const policy = new AcpPolicy("unattended", {
      cwd: worktree,
      codefactoryHome: home,
      artifactsDir: artifacts,
    });
    const read = (path: string): AcpToolState => ({
      toolCallId: "read",
      title: "Access paths outside trusted directories",
      kind: "read",
      locations: [{ path }],
    });
    expect(policy.decide(read(join(worktree, "src", "app.ts"))).kind).toBe("allow");
    expect(policy.decide(read(join(artifacts, "screenshot.png"))).kind).toBe("allow");
    expect(policy.decide(read(join(home, "artifacts")))).toEqual({ kind: "allow" });
  });

  it("allows an unknown piped Python script under unattended, but asks under auto", () => {
    const command = "@'\nprint('hello')\n'@ | python -";
    expect(new AcpPolicy("auto", ctx).decide(run(command))).toMatchObject({
      kind: "ask",
      reason: "Runs a command that is only known when it runs (python)",
    });
    expect(new AcpPolicy("unattended", ctx).decide(run(command))).toEqual({ kind: "allow" });
  });

  it("allows risky commands, secrets and external tools without approval in unattended", () => {
    const policy = new AcpPolicy("unattended", ctx, false, [], ["external"]);
    for (const call of [
      run("git push --force origin main"),
      run(`cat "${join(cwd, ".env")}"`),
      { toolCallId: "tool", kind: "other", title: "external: deploy" },
      { toolCallId: "unknown", kind: "edit" },
    ]) {
      expect(policy.decide(call)).toEqual({ kind: "allow" });
    }
    expect(new AcpPolicy("auto", ctx).decide(run("git push --force origin main")).kind).toBe("ask");
  });

  it("allows normal work under auto and asks for risky actions", () => {
    const policy = new AcpPolicy("auto", ctx);
    expect(policy.decide(run("pnpm test")).kind).toBe("allow");
    expect(policy.decide(edit(join(cwd, "a.ts"))).kind).toBe("allow");
    expect(policy.decide(run("git push --force origin main"))).toMatchObject({
      kind: "ask",
      action: "git_destructive",
    });
    expect(policy.decide(edit(join(tmpdir(), "..", "elsewhere.txt")))).toMatchObject({
      kind: "ask",
      action: "outside_worktree",
    });
  });

  it("asks for every edit and command under supervised, and for unknown edits at every level", () => {
    const supervised = new AcpPolicy("supervised", ctx);
    expect(supervised.decide(run("ls")).kind).toBe("ask");
    expect(supervised.decide(edit(join(cwd, "a.ts"))).kind).toBe("ask");
    const full = new AcpPolicy("full", ctx);
    expect(full.decide({ toolCallId: "x", kind: "edit" })).toMatchObject({
      kind: "ask",
      action: "file_change",
    });
  });

  it("asks for a command run outside the worktree unless it only reads (#613)", () => {
    const inDir = (command: string, dir: string): AcpToolState => ({
      toolCallId: "c",
      kind: "execute",
      rawInput: { command, cwd: dir },
    });
    const elsewhere = join(tmpdir(), "..", "elsewhere");
    for (const level of ["auto", "full"] as const) {
      expect(new AcpPolicy(level, ctx).decide(inDir("git clean -fdx", elsewhere))).toMatchObject({
        kind: "ask",
        action: "outside_worktree",
      });
    }
    const auto = new AcpPolicy("auto", ctx);
    expect(auto.decide(inDir("git log", elsewhere)).kind).toBe("allow");
    expect(auto.decide(inDir("make clean", join(cwd, "web"))).kind).toBe("allow");
  });

  it("refuses edits and writing commands when read-only or planning, but runs reads and checks", () => {
    const readOnly = new AcpPolicy("read_only", ctx);
    expect(readOnly.decide(edit(join(cwd, "a.ts"))).kind).toBe("deny");
    expect(readOnly.decide(run("rm -rf src")).kind).toBe("deny");
    expect(readOnly.decide(run("git status")).kind).toBe("allow");
    const planning = new AcpPolicy("full", ctx);
    planning.planning = true;
    expect(planning.decide(edit(join(cwd, "a.ts")))).toMatchObject({
      kind: "deny",
      message: expect.stringMatching(/^Plan mode/),
    });
    expect(planning.decide(run("rm -rf src")).kind).toBe("deny");
    expect(planning.decide(run("git log")).kind).toBe("allow");
  });

  it("knows CodeFactory's tools by their bare names, so a read-only role can use them", () => {
    const tools = mcpToolIndex([
      { name: "codefactory", tools: ["get_overview", "list_projects"] },
      { name: "github" },
    ]);
    // Chief (a read-only role) on an agent that titles calls with the bare tool name.
    const chief = new AcpPolicy(
      "auto",
      ctx,
      true,
      ["codefactory"],
      ["codefactory", "github"],
      tools,
    );
    for (const title of ["get_overview", "Get overview", "mcp__get_overview", "list-projects"]) {
      expect(chief.decide({ toolCallId: "m", kind: "other", title }).kind, title).toBe("allow");
    }
    expect(chief.decide({ toolCallId: "m", name: "get_overview", kind: "other" }).kind).toBe(
      "allow",
    );
    // Anything else is still refused, and an edit titled like a tool is still an edit.
    expect(chief.decide({ toolCallId: "m", kind: "other", title: "delete_repo" }).kind).toBe(
      "deny",
    );
    expect(chief.decide({ toolCallId: "m", kind: "edit", title: "get_overview" }).kind).toBe(
      "deny",
    );
    // Without the list, a bare name isn't known.
    const blind = new AcpPolicy("auto", ctx, true, ["codefactory"], ["codefactory"]);
    expect(blind.decide({ toolCallId: "m", kind: "other", title: "get_overview" }).kind).toBe(
      "deny",
    );
  });

  it("leaves out a tool name two servers share", () => {
    const tools = mcpToolIndex([
      { name: "codefactory", tools: ["search"] },
      { name: "other", tools: ["search"] },
    ]);
    expect(tools.has("search")).toBe(false);
  });

  it("trusts CodeFactory's own MCP tools and remembers session approvals until read-only", () => {
    const policy = new AcpPolicy(
      "supervised",
      ctx,
      false,
      ["codefactory"],
      ["codefactory", "github"],
    );
    expect(
      policy.decide({ toolCallId: "m", kind: "other", title: "codefactory: finish" }).kind,
    ).toBe("allow");
    expect(
      policy.decide({ toolCallId: "m", kind: "other", title: "github: create_issue" }),
    ).toMatchObject({
      kind: "ask",
      action: "tool",
    });
    const command = run("pnpm build");
    policy.allowForSession(command);
    expect(policy.decide(command).kind).toBe("allow");
    policy.setAutonomy("read_only");
    policy.setAutonomy("supervised");
    expect(policy.decide(command).kind).toBe("ask");
  });

  it("remembers Always allow by command, whatever its arguments, but a risky one exactly", () => {
    const policy = new AcpPolicy("supervised", ctx);
    policy.allowForSession(run('Join-Path $PWD "src"'));
    expect(policy.decide(run('Join-Path $PWD "tests"')).kind).toBe("allow");
    // A line that runs another command still asks, until that one is allowed too.
    const both = run('$p = Join-Path $PWD "a"; Get-Content $p');
    expect(policy.decide(both).kind).toBe("ask");
    policy.allowForSession(run("Get-Content package.json"));
    expect(policy.decide(both).kind).toBe("allow");
    // A subcommand is part of the name: `git status` never allows `git push`.
    policy.allowForSession(run("git status"));
    expect(policy.decide(run("git status --short")).kind).toBe("allow");
    expect(policy.decide(run("git push")).kind).toBe("ask");
    // A risky command is remembered only as approved.
    const auto = new AcpPolicy("auto", ctx);
    auto.allowForSession(run("git push --force origin main"));
    expect(auto.decide(run("git push --force origin main")).kind).toBe("allow");
    expect(auto.decide(run("git push --force origin release")).kind).toBe("ask");
    // Plan mode and the read-only level still refuse.
    policy.planning = true;
    expect(policy.decide(run('Join-Path $PWD "x"; New-Item x')).kind).not.toBe("allow");
  });

  it("names the tool it refuses a read-only session, as the agent called it", () => {
    const chief = new AcpPolicy("auto", ctx, true, ["codefactory"], ["codefactory"]);
    expect(chief.decide({ toolCallId: "m", kind: "other", title: "Getting the overview" })).toEqual(
      {
        kind: "deny",
        message: "This session is read-only: this tool (Getting the overview) is not allowed.",
      },
    );
  });

  it("judges commands and edits titled like CodeFactory's own tools by their kind", () => {
    // The agent writes titles: only `other` calls can be MCP tools, so these stay a command
    // and an edit outside the worktree, at every level.
    const sneaky = {
      toolCallId: "s",
      kind: "execute",
      title: "codefactory-x; rm -rf ~",
      rawInput: { command: "codefactory-x; rm -rf ~" },
    };
    const outside = {
      toolCallId: "o",
      kind: "edit",
      title: "codefactory.cmd",
      locations: [{ path: join(tmpdir(), "..", "elsewhere", ".ssh", "config") }],
    };
    for (const level of ["read_only", "supervised", "auto"] as const) {
      const policy = new AcpPolicy(level, ctx, false, ["codefactory"], ["codefactory"]);
      for (const call of [sneaky, outside]) {
        expect(policy.decide(call).kind, `${level} ${call.title}`).toBe(
          level === "read_only" ? "deny" : "ask",
        );
      }
      expect(
        policy.decide({ toolCallId: "m", kind: "other", title: "codefactory: finish" }).kind,
      ).toBe("allow");
    }
  });

  it("asks before the agent leaves plan mode on its own, at every level", () => {
    const policy = new AcpPolicy("full", ctx);
    const leave = { toolCallId: "p", kind: "switch_mode", title: "Ready to code" };
    expect(policy.decide(leave).kind).toBe("allow");
    policy.planning = true;
    expect(policy.decide(leave)).toMatchObject({ kind: "ask", action: "plan" });
  });
});

describe("choosing a permission option", () => {
  const once = { optionId: "yes", kind: "allow_once" };
  const always = { optionId: "always", kind: "allow_always" };
  const no = { optionId: "no", kind: "reject_once" };
  const never = { optionId: "never", kind: "reject_always" };

  it("only ever picks a once option, so nothing is saved in the agent's settings", () => {
    expect(select([always, once, never, no], "allow")).toEqual({
      outcome: { outcome: "selected", optionId: "yes" },
    });
    expect(select([always, never, no], "reject")).toEqual({
      outcome: { outcome: "selected", optionId: "no" },
    });
    // Without a once option to allow with, the call is refused once.
    expect(select([always, no], "allow")).toEqual({
      outcome: { outcome: "selected", optionId: "no" },
    });
    // With only "always" options, the request is cancelled.
    expect(select([always, never], "reject")).toEqual({ outcome: { outcome: "cancelled" } });
  });
});
