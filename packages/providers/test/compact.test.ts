import { AgentEvent, type SessionOptions } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { ClaudeEventMapper } from "../src/claude/mapper";
import { FAKE_COMPACTED_CONTEXT_TOKENS } from "../src/fake/compact";
import { FakeSession } from "../src/fake/session";

const notices = (events: AgentEvent[]) =>
  events.flatMap((e) =>
    e.type === "item.completed" && e.item.kind === "notice"
      ? [{ id: e.item.id, code: e.item.code, message: e.item.message }]
      : [],
  );

describe("Compact now, per provider", () => {
  it("Claude: a compaction turn shows its notice at once and takes the context it leaves", () => {
    const events: AgentEvent[] = [];
    let n = 0;
    const mapper = new ClaudeEventMapper({
      sessionId: "s1",
      cwd: "/work/repo",
      emit: (e) => events.push(AgentEvent.parse(e)),
      newId: () => `id${++n}`,
    });
    mapper.start();
    const turnId = mapper.beginCompaction();
    expect(events.some((e) => e.type === "turn.started" && e.turnId === turnId)).toBe(true);
    // The CLI's own status doesn't add a second notice.
    mapper.handle({ type: "system", subtype: "status", status: "compacting" });
    mapper.handle({
      type: "system",
      subtype: "compact_boundary",
      compact_metadata: { trigger: "manual", pre_tokens: 150_000, post_tokens: 12_000 },
    });
    mapper.handle({ type: "result", subtype: "success", is_error: false, usage: {} });
    const [compacting, compacted] = notices(events);
    expect(compacting).toMatchObject({ code: "compacting" });
    expect(compacted).toMatchObject({ id: compacting?.id, code: "context_compacted" });
    expect(notices(events)).toHaveLength(2);
    const usage = events.findLast((e) => e.type === "usage.updated");
    expect(usage?.type === "usage.updated" && usage.usage.contextTokens).toBe(12_000);
    expect(events.at(-1)).toMatchObject({ type: "turn.completed", turnId });
    expect(events.some((e) => e.type === "item.completed" && e.item.kind === "user_message")).toBe(
      false,
    );
  });

  it("Fake: compacts as a turn of its own, and refuses while a turn runs", async () => {
    const session = new FakeSession(
      { sessionId: "s1", role: "agent", cwd: "/repo", autonomy: "auto" } as SessionOptions,
      { followups: false },
    );
    await session.compact();
    await expect(session.compact()).rejects.toMatchObject({ code: "turn_running" });
    const events: AgentEvent[] = [];
    for await (const event of session.events) {
      events.push(event);
      if (event.type === "turn.completed") break;
    }
    expect(notices(events).map((x) => x.code)).toEqual(["compacting", "context_compacted"]);
    const usage = events.find((e) => e.type === "usage.updated");
    expect(usage?.type === "usage.updated" && usage.usage.contextTokens).toBe(
      FAKE_COMPACTED_CONTEXT_TOKENS,
    );
    await session.close();
  });
});
