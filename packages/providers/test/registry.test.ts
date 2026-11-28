import { ProviderInfo } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { getProvider, listProviders, providerInfo } from "../src";

describe("provider registry", () => {
  it("lists the built-in providers with honest capabilities", () => {
    expect(listProviders().map((p) => p.id)).toEqual(["claude", "copilot", "cline"]);
    const claude = getProvider("claude");
    expect(claude?.capabilities()).toMatchObject({ subagents: true, planMode: true, steer: true });
    // The ACP CLIs: no steering, questions or subagents; approvals and read-only by policy.
    for (const id of ["copilot", "cline"]) {
      expect(getProvider(id)?.capabilities(), id).toMatchObject({
        steer: false,
        userQuestions: false,
        subagents: false,
        approvals: true,
        readOnly: true,
        liveAutonomy: true,
      });
    }
    expect(getProvider("copilot")?.displayName).toBe("GitHub Copilot");
    for (const p of listProviders()) {
      ProviderInfo.parse(providerInfo(p));
      // Providers without one-shot calls offer no utility model.
      if (p.utilityModel) expect(p.utilityModel().providerId).toBe(p.id);
    }
    expect(getProvider("nope")).toBeUndefined();
  });
});
