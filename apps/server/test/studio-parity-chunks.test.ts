import { StudioLegacyModule, StudioParity, type StudioParityItem } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { chunksOf, PIECE, piecesOf, RULES_PER_CHUNK } from "../src/services/studio/parity-chunks";
import { chunkKey, settleTry } from "../src/services/studio/parity-result";

/** A big capability is compared in parts, and nothing falls between them. */

const javaFile = (methods: number) =>
  Array.from({ length: methods }, (_, m) =>
    [
      `  public void check${m}(Loan loan) {`,
      ...Array.from(
        { length: 30 },
        (_, k) => `    if (loan.amount${k} > ${m * 100 + k}) reject("rule ${m}.${k}");`,
      ),
      "  }",
      "",
    ].join("\n"),
  ).join("\n");

const feature = (
  name: string,
  rules: number,
  path: string,
  at = (_k: number) => null as number | null,
) => ({
  id: `LF-${name}`,
  name,
  summary: `${name} summary`,
  code: [{ path, line: null }],
  rules: Array.from({ length: rules }, (_, k) => ({
    id: `${name}-${k}`,
    statement: `Rule ${k}`,
    code: { path, line: at(k) },
  })),
});

const inventory = (features: ReturnType<typeof feature>[]) => {
  const mod = StudioLegacyModule.parse({
    module: "credit",
    code: "CREDIT",
    scannedAt: "2026-12-31T04:00:00.000Z",
    features,
  });
  return mod.features.map((feature) => ({ mod, feature }));
};

describe("cutting a capability into parts", () => {
  it("keeps a small capability in one part", () => {
    const files = { "Small.java": javaFile(3) };
    const got = chunksOf(
      inventory([feature("small", 12, "Small.java")]),
      (p) => files[p as keyof typeof files] ?? "",
    );
    expect(got).toHaveLength(1);
    expect(got[0]?.rules).toHaveLength(12);
  });

  it("puts every rule in exactly one part, no part over the limit, every line in some part", () => {
    const big = javaFile(60);
    const lines = big.split("\n").length;
    const files: Record<string, string> = { "Credit.java": big, "Other.java": javaFile(4) };
    const got = chunksOf(
      inventory([
        // 420 rules spread through the big file by line, as a read would place them.
        ...[0, 1, 2].map((part) =>
          feature(
            `assess${part}`,
            140,
            "Credit.java",
            (k) => Math.floor(((part * 140 + k) / 420) * lines) + 1,
          ),
        ),
        feature("other", 10, "Other.java"),
        feature("config", 3, "app.properties"),
      ]),
      (p) => files[p] ?? "",
    );
    const ids = got.flatMap((c) => c.rules.map((r) => r.id));
    expect(ids).toHaveLength(433);
    expect(new Set(ids).size).toBe(433);
    for (const c of got) expect(c.rules.length).toBeLessThanOrEqual(RULES_PER_CHUNK);
    const seen = new Set<number>();
    for (const c of got)
      for (const p of c.parts.filter((x) => x.path === "Credit.java"))
        for (let l = p.from; l <= p.to; l++) seen.add(l);
    expect(seen.size).toBe(lines);
    // A config file is never the code compared.
    expect(got.flatMap((c) => c.parts).some((p) => p.path === "app.properties")).toBe(false);
  });

  it("cuts a long file where a method starts, repeating lines across the cut", () => {
    const pieces = piecesOf("Credit.java", javaFile(40));
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) expect(p.text.length).toBeLessThanOrEqual(PIECE + 2_000);
    const [a, b] = pieces;
    expect(b && a && b.from <= a.to).toBe(true);
    const lastLine = a?.text.split("\n").at(-1) ?? "";
    expect(lastLine.replace(/^\d+: /, "")).toMatch(/^\s*$|^ {2}}/);
  });
});

describe("a capability compared in parts", () => {
  const item = (id: string, chunk: number): StudioParityItem =>
    ({
      id,
      subject: id,
      kind: "rule",
      result: "missing",
      contractId: "",
      chunk,
    }) as StudioParityItem;
  const keys = [
    { key: chunkKey(0), name: "part 1", rules: ["r1", "r2", "r3"] },
    { key: chunkKey(1), name: "part 2", rules: ["r4", "r5"] },
  ];
  const entry = (over: Partial<StudioParity> = {}) =>
    StudioParity.parse({
      capabilityId: "c1",
      status: "checking",
      startedAt: "2026-12-31T04:00:00Z",
      ...over,
    });

  it("records the rules compared and those said the same, part by part", () => {
    const got = settleTry(
      entry(),
      keys,
      new Map([
        [chunkKey(0), { ok: true as const, items: [item("gap", 0)], same: ["r2", "r9"] }],
        [chunkKey(1), { ok: false as const, error: "Timed out" }],
      ]),
      "2026-12-31T04:05:00Z",
    );
    expect(got.covered).toEqual(["r1", "r2", "r3"]);
    // A rule of another part isn't kept as the same.
    expect(got.same).toEqual(["r2"]);
    expect(got.failed.map((f) => f.check)).toEqual([chunkKey(1)]);
    const retried = settleTry(
      got,
      keys,
      new Map([[chunkKey(1), { ok: true as const, items: [], same: ["r4"] }]]),
      "2026-12-31T04:06:00Z",
    );
    expect(retried).toMatchObject({
      status: "done",
      covered: ["r1", "r2", "r3", "r4", "r5"],
      same: ["r2", "r4"],
    });
    expect(retried.items.map((i) => i.id)).toEqual(["gap"]);
  });

  it("asks every part again when a failure was saved before parts", () => {
    const got = settleTry(
      entry({ failed: [{ check: "main", name: "The business rules", error: "x" }] }),
      keys,
      new Map([[chunkKey(0), { ok: true as const, items: [] }]]),
      "2026-12-31T04:05:00Z",
    );
    expect(got.failed.map((f) => f.check)).toEqual([chunkKey(1)]);
  });
});
