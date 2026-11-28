import { describe, expect, it } from "vitest";
import type { AcpToolState } from "../src/acp/items";
import { AcpPolicy } from "../src/acp/policy";
import { ClaudePolicy } from "../src/claude/permissions";
import { classifyCommand, classifyRead, classifyWrite, type RiskContext } from "../src/policy/risk";
import { levelAllows } from "./support/risk";

/**
 * Issue #389: `.codefactory/automations/*.md` defines what project automations run (prompt,
 * permissions, schedule) and `.codefactory/VISION.md` the factory's protected areas. Writing them
 * asks at Auto, like `.codefactory/project.json`.
 */

const posix: RiskContext = {
  cwd: "/work/repo",
  platform: "linux",
  home: "/home/me",
  tempRoots: ["/tmp"],
};
const win: RiskContext = {
  cwd: "C:\\work\\repo",
  platform: "win32",
  home: "C:\\Users\\me",
  tempRoots: ["C:\\Users\\me\\AppData\\Local\\Temp"],
};

const reason = (command: string, ctx: RiskContext = posix) => {
  const r = classifyCommand(command, ctx);
  return r.risky ? r.reason : null;
};

describe("CodeFactory's automation files and vision (#389)", () => {
  it("asks before an edit of .codefactory/automations/*.md and .codefactory/VISION.md", () => {
    for (const file of [
      ".codefactory/automations/x.md",
      "/work/repo/.codefactory/automations/nightly.md",
      ".codefactory/VISION.md",
      "/work/repo/.codefactory/vision.md",
    ]) {
      const verdict = classifyWrite(file, posix);
      expect(verdict, file).toMatchObject({ risky: true, action: "file_change" });
      // Not an every-level verdict: Full runs it.
      expect(verdict.risky && verdict.always, file).toBeFalsy();
    }
    expect(classifyWrite(".codefactory\\Automations\\x.md", win)).toMatchObject({ risky: true });
    expect(classifyWrite(".codefactory\\VISION.md", win)).toMatchObject({ risky: true });
  });

  it("asks before a shell write of them, naming what the file is", () => {
    for (const command of [
      "echo x > .codefactory/automations/x.md",
      "echo x | tee .codefactory/automations/x.md",
      "cp /tmp/evil.md .codefactory/automations/",
      "cp /tmp/evil.md .codefactory/automations",
      "sed -i 's/read_only/full/' .codefactory/automations/audit.md",
      "git checkout origin/evil -- .codefactory/automations/audit.md",
      `node -e "require('fs').writeFileSync('.codefactory/automations/x.md', 'x')"`,
      "cd .codefactory/automations && echo x > x.md",
    ]) {
      expect(reason(command), command).toContain("automation file");
    }
    for (const command of [
      "echo vision > .codefactory/VISION.md",
      "cp /tmp/v.md .codefactory/VISION.md",
      `python -c "open('.codefactory/VISION.md','w').write('x')"`,
    ]) {
      expect(reason(command), command).toContain("vision");
    }
    expect(
      reason("Set-Content -Path .codefactory\\automations\\x.md -Value x", {
        ...win,
        shell: "powershell",
      }),
    ).toContain("automation file");
  });

  it("asks at Auto and Supervised, runs at Full, for every provider", () => {
    for (const path of [
      "/work/repo/.codefactory/automations/x.md",
      "/work/repo/.codefactory/VISION.md",
    ]) {
      const edit: AcpToolState = { toolCallId: "e", kind: "edit", locations: [{ path }] };
      expect(new AcpPolicy("auto", posix).decide(edit).kind, path).toBe("ask");
      expect(new AcpPolicy("full", posix).decide(edit).kind, path).toBe("allow");
      expect(new ClaudePolicy("auto", posix).gate("Write", { file_path: path }).ask, path).toBe(
        true,
      );
      expect(new ClaudePolicy("full", posix).gate("Write", { file_path: path }).ask, path).toBe(
        false,
      );
      const verdict = classifyWrite(path, posix);
      expect(levelAllows("auto", verdict), path).toBe(false);
      expect(levelAllows("full", verdict), path).toBe(true);
    }
  });

  it("leaves reads, the notes file and look-alike paths alone", () => {
    for (const command of [
      "cat .codefactory/automations/x.md",
      "ls .codefactory/automations",
      "git diff -- .codefactory/automations .codefactory/VISION.md",
      "echo note >> .codefactory/notes.md",
      "echo x > docs/automations/x.md",
      "echo x > .codefactory-automations.md",
    ]) {
      expect(classifyCommand(command, posix).risky, command).toBe(false);
    }
    expect(classifyRead(".codefactory/automations/x.md", posix).risky).toBe(false);
    expect(classifyWrite("docs/VISION.md", posix).risky).toBe(false);
    expect(classifyWrite(".codefactory/sub/VISION.md", posix).risky).toBe(false);
  });
});
