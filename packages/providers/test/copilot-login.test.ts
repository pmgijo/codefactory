import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readCopilotLogin } from "../src/copilot";

const homes: string[] = [];

function homeWithConfig(config: string): string {
  const home = mkdtempSync(join(tmpdir(), "codefactory-copilot-login-"));
  homes.push(home);
  mkdirSync(join(home, ".copilot"));
  writeFileSync(join(home, ".copilot", "config.json"), config);
  return home;
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("Copilot login detection", () => {
  it("reads the current CLI's account without returning credentials", () => {
    const home = homeWithConfig(
      '// User settings\n{"lastLoggedInUser":{"login":"ada","token":"secret"},"loggedInUsers":[{"login":"other"}]}',
    );
    const login = readCopilotLogin({}, home);
    expect(login).toEqual({ loggedIn: true, authMethod: "github", account: "ada" });
    expect(JSON.stringify(login)).not.toContain("secret");
  });

  it("falls back to a saved user and supports the older field names", () => {
    const current = homeWithConfig(
      '{"lastLoggedInUser":{"login":""},"loggedInUsers":[{},{"login":"ada"}]}',
    );
    const older = homeWithConfig('{"last_logged_in_user":{"login":"legacy"}}');
    expect(readCopilotLogin({}, current).account).toBe("ada");
    expect(readCopilotLogin({}, older).account).toBe("legacy");
  });

  it("reports missing and unreadable config and gives environment tokens precedence", () => {
    const home = homeWithConfig("{ invalid json");
    expect(readCopilotLogin({}, home)).toMatchObject({ loggedIn: null });
    expect(readCopilotLogin({ GH_TOKEN: "secret" }, home)).toEqual({
      loggedIn: true,
      authMethod: "GH_TOKEN",
      account: null,
    });
    rmSync(join(home, ".copilot", "config.json"));
    expect(readCopilotLogin({}, home)).toEqual({
      loggedIn: false,
      authMethod: null,
      account: null,
    });
  });
});
