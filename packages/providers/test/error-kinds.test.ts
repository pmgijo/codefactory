import { AgentEvent } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { ClaudeEventMapper } from "../src/claude/mapper";

function claude() {
  const events: AgentEvent[] = [];
  let n = 0;
  const mapper = new ClaudeEventMapper({
    sessionId: "s1",
    cwd: "/work",
    emit: (e) => events.push(AgentEvent.parse(e)),
    newId: () => `id${++n}`,
  });
  mapper.start();
  mapper.beginTurn();
  const failure = () => {
    const last = events.at(-1);
    if (last?.type !== "turn.failed") throw new Error(`expected turn.failed, got ${last?.type}`);
    return last.error;
  };
  return { mapper, failure };
}

const errorResult = (extra: object) => ({
  type: "result",
  subtype: "success",
  is_error: true,
  result: "API Error",
  total_cost_usd: 0,
  ...extra,
});
const failedAssistant = (error: string, text = "") => ({
  type: "assistant",
  message: { id: "m1", content: text ? [{ type: "text", text }] : [] },
  parent_tool_use_id: null,
  error,
});

describe("Claude turn failures", () => {
  it("names an overloaded API as transient, from the assistant error or the HTTP status", () => {
    const a = claude();
    a.mapper.handle(failedAssistant("overloaded", "API Error: 529 Overloaded"));
    a.mapper.handle(errorResult({ api_error_status: 529, terminal_reason: "api_error" }));
    expect(a.failure()).toMatchObject({ code: "overloaded", kind: "transient", retryable: true });

    const b = claude();
    b.mapper.handle(errorResult({ api_error_status: 502 }));
    expect(b.failure()).toMatchObject({ kind: "transient" });
  });

  it("names a rejected usage window a usage limit, with when it resets", () => {
    const { mapper, failure } = claude();
    mapper.handle({
      type: "rate_limit_event",
      rate_limit_info: { status: "rejected", rateLimitType: "five_hour", resetsAt: 1794330000 },
    });
    mapper.handle(failedAssistant("rate_limit", "You've hit your limit"));
    mapper.handle(errorResult({ api_error_status: 429 }));
    expect(failure()).toMatchObject({
      kind: "usage_limit",
      retryAt: "2026-11-10T17:00:00.000Z",
      retryable: true,
    });
  });

  it("treats throttling without a rejected window as transient", () => {
    const { mapper, failure } = claude();
    mapper.handle(failedAssistant("rate_limit"));
    mapper.handle(errorResult({ api_error_status: 429 }));
    expect(failure()).toMatchObject({ kind: "transient" });
    expect(failure().retryAt).toBeUndefined();
  });

  it("names a model gateway's exhausted budget a usage limit, though no window says so", () => {
    // What Claude Code reports when Portkey refuses a request because the key's budget is spent.
    const budget = claude();
    budget.mapper.handle(failedAssistant("rate_limit"));
    budget.mapper.handle(
      errorResult({
        api_error_status: 429,
        result: "API Error: 429 Budget limit exceeded for this API key. Please contact your admin.",
      }),
    );
    expect(budget.failure()).toMatchObject({ kind: "usage_limit", retryable: true });
    expect(budget.failure().retryAt).toBeUndefined();

    const precondition = claude();
    precondition.mapper.handle(
      errorResult({ api_error_status: 412, result: "API Error: 412 Budget exhausted" }),
    );
    expect(precondition.failure()).toMatchObject({ kind: "usage_limit" });

    // The status only in the text: still the gateway's budget.
    const textOnly = claude();
    textOnly.mapper.handle(
      errorResult({ result: "API Error: 412 Portkey Usage Limits Policy aad5c3ac-c351" }),
    );
    expect(textOnly.failure()).toMatchObject({ kind: "usage_limit" });
  });

  it("names a full context, a login problem and a hard stop", () => {
    const full = claude();
    full.mapper.handle(
      errorResult({ terminal_reason: "prompt_too_long", result: "Prompt is too long" }),
    );
    expect(full.failure()).toMatchObject({ kind: "context_full", retryable: false });

    const auth = claude();
    auth.mapper.handle(failedAssistant("authentication_failed"));
    auth.mapper.handle(errorResult({ api_error_status: 401 }));
    expect(auth.failure()).toMatchObject({ kind: "auth", code: "authentication_failed" });

    // A refused key in the text alone, as a gateway answers it.
    const badKey = claude();
    badKey.mapper.handle(
      errorResult({ result: "Failed to authenticate. API Error: 401 Invalid bearer token" }),
    );
    expect(badKey.failure()).toMatchObject({ kind: "auth", retryable: false });

    const turns = claude();
    turns.mapper.handle(errorResult({ subtype: "error_max_turns", is_error: true }));
    expect(turns.failure()).toMatchObject({ kind: "fatal", code: "error_max_turns" });

    const internal = claude();
    internal.mapper.handle(errorResult({ subtype: "error_during_execution", errors: ["boom"] }));
    expect(internal.failure()).toMatchObject({ kind: "transient", message: "boom" });
  });

  it("forgets the previous turn's signals", () => {
    const { mapper, failure } = claude();
    mapper.handle(failedAssistant("rate_limit"));
    mapper.handle(errorResult({ api_error_status: 429 }));
    mapper.beginTurn();
    mapper.handle(errorResult({ subtype: "error_max_budget_usd" }));
    expect(failure()).toMatchObject({ kind: "fatal", code: "error_max_budget_usd" });
  });
});
