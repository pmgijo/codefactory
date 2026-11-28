import { tmpdir } from "node:os";
import type { SessionOptions } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { buildQueryOptions } from "../src/claude/options";
import { explicitModel } from "../src/util/model";

const base: SessionOptions = {
  sessionId: "s1",
  role: "agent",
  cwd: tmpdir(),
  autonomy: "auto",
  mcpServers: [],
  additionalDirectories: [],
  planMode: false,
};

function claudeOptions(model: string | undefined) {
  return buildQueryOptions({
    session: { ...base, model },
    executable: { kind: "native", path: "/bin/claude" } as never,
    canUseTool: async () => ({ behavior: "allow", updatedInput: {} }),
    hooks: {},
    abortController: new AbortController(),
  });
}

describe("the Default model", () => {
  it("is never sent as a model id", () => {
    expect(explicitModel("default")).toBeUndefined();
    expect(explicitModel(" ")).toBeUndefined();
    expect(explicitModel(null)).toBeUndefined();
    expect(explicitModel(undefined)).toBeUndefined();
    expect(explicitModel("gpt-5.5")).toBe("gpt-5.5");
  });

  it("leaves the model out for Claude so the CLI uses its own default", () => {
    expect(claudeOptions("default")).not.toHaveProperty("model");
    expect(claudeOptions(undefined)).not.toHaveProperty("model");
    expect(claudeOptions("opus")).toMatchObject({ model: "opus" });
  });
});
