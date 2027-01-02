import type { RawEventEnvelope } from "@codefactory/contracts";
import { expect, it } from "vitest";
import { slimStudio } from "../src/realtime/hub";

const at = "2027-01-02T00:00:00.000Z";
const studio = (seq: number, projectId: string): RawEventEnvelope =>
  ({
    seq,
    type: "studio.doc.updated",
    sessionId: null,
    at,
    payload: {
      doc: { projectId, createdAt: at, updatedAt: at, parity: Array(1000).fill({ big: "x" }) },
    },
  }) as unknown as RawEventEnvelope;

it("sends clients only the newest record change per project, cut to its project and times", () => {
  const other = { seq: 3, type: "session.created", sessionId: "s", at, payload: {} };
  const out = slimStudio([
    studio(1, "p1"),
    studio(2, "p2"),
    other as unknown as RawEventEnvelope,
    studio(4, "p1"),
  ]);
  expect(out.map((e) => e.seq)).toEqual([2, 3, 4]);
  expect(out[2]?.payload).toEqual({ doc: { projectId: "p1", createdAt: at, updatedAt: at } });
  expect(JSON.stringify(out).length).toBeLessThan(1_000);
});
