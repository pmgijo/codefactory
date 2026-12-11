import { CODEFACTORY_VERSION } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { runnerNeedsUpgrade } from "../src/runner/client";

describe("runner upgrade detection", () => {
  const base = { pty: true, browser: true, git: true, mcpProxy: true };

  it("replaces a same-version runner that lacks the open unattended policy", () => {
    expect(runnerNeedsUpgrade(CODEFACTORY_VERSION, base)).toBe(true);
    expect(runnerNeedsUpgrade(CODEFACTORY_VERSION, { ...base, unattendedPolicy: false })).toBe(
      true,
    );
    expect(runnerNeedsUpgrade(CODEFACTORY_VERSION, { ...base, unattendedPolicy: true })).toBe(true);
    expect(runnerNeedsUpgrade(CODEFACTORY_VERSION, { ...base, unattendedOpenAccess: true })).toBe(
      false,
    );
    expect(runnerNeedsUpgrade("0.0.0-old", { ...base, unattendedOpenAccess: true })).toBe(true);
  });
});
