import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { StudioContract, StudioDoc, StudioFolder } from "@codefactory/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { areasFrom } from "../src/services/studio/area-find";
import { areaCapabilities, scopeDoc } from "../src/services/studio/area-scope";
import { compareContract, contractsOf, type SentCall } from "../src/services/studio/downstream";
import { byPath, covers, filesUnder, piecesOf, splitFolders } from "../src/services/studio/folders";
import { settleItem } from "../src/services/studio/parity";
import { type KnownPart, partsToRead } from "../src/services/studio/reading-parts";
import { removeTree } from "./support/remove-tree";

const root = mkdtempSync(join(tmpdir(), "codefactory-areas-"));
const write = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
afterAll(() => removeTree(root));

describe("reading only what is needed", () => {
  const units = ["apps/web", "apps/api"];
  const files = [
    "apps/api/src/pay/pay.ts",
    "apps/api/src/users/users.ts",
    "apps/web/app/pay/page.tsx",
    "apps/web/app/users/page.tsx",
  ];
  for (const f of files) write(f, `export const at = "${f}";\n`);
  const pay = { name: "Payments", folders: ["apps/web/app/pay", "apps/api/src/pay"] };
  const known = (parts: ReturnType<typeof partsToRead>): KnownPart[] =>
    parts.map((p) => ({ ...p, done: true }));

  it("reads an area's folders across apps and nothing else", () => {
    const parts = partsToRead(root, files, units, [], pay);
    expect(parts.map((p) => [p.module, p.files])).toEqual([
      ["apps/api (Payments)", ["apps/api/src/pay/pay.ts"]],
      ["apps/web (Payments)", ["apps/web/app/pay/page.tsx"]],
    ]);
    // Everything else later reads only what the area didn't, and no file is in two parts.
    const all = partsToRead(root, files, units, known(parts), null);
    expect(all.filter((p) => !p.fresh).flatMap((p) => p.files)).toEqual([
      "apps/api/src/users/users.ts",
      "apps/web/app/users/page.tsx",
    ]);
    expect(all.flatMap((p) => p.files).sort()).toEqual(files);
  });

  it("uses a whole app already read, until a file in it changes", () => {
    const whole = known(partsToRead(root, files, units, [], null));
    expect(partsToRead(root, files, units, whole, pay).every((p) => p.fresh)).toBe(true);
    write("apps/api/src/pay/pay.ts", 'export const at = "apps/api/src/pay/pax.ts";\n');
    const again = partsToRead(root, files, units, whole, pay);
    expect(again.map((p) => [p.module, p.fresh])).toEqual([
      ["apps/api", false],
      ["apps/web", true],
    ]);
  });

  it("gives a changed file a new piece and leaves the others as they were", () => {
    for (let i = 0; i < 12; i++) write(`big/m${i}/a.ts`, `// ${i}\n${"const x = 1;\n".repeat(60)}`);
    const list = filesUnder(root, "big");
    const before = piecesOf(root, list, 4_000).map((p) => p.text);
    expect(before.length).toBeGreaterThan(2);
    write("big/m5/a.ts", `// five\n${"const y = 2;\n".repeat(60)}`);
    const after = piecesOf(root, list, 4_000).map((p) => p.text);
    expect(after.filter((t) => !before.includes(t))).toHaveLength(1);
  });

  it("goes through folders as a file tree lists them", () => {
    const paths = ["src/b", "a-b/x", "Web", "a/x", "a", "part10", "part2"];
    expect(paths.sort(byPath)).toEqual(["a", "a/x", "a-b/x", "part2", "part10", "src/b", "Web"]);
  });

  it("reads all of a long file, in parts", () => {
    write("long/a.ts", Array.from({ length: 9_000 }, (_, i) => `const v${i} = ${i};`).join("\n"));
    const text = piecesOf(root, ["long/a.ts"])
      .map((p) => p.text)
      .join("");
    expect(text).toContain("9000|const v8999 = 8999;");
    expect(text).toContain("### long/a.ts (lines 1 to ");
  });

  it("splits folders without losing a file", () => {
    const tree = ["a/x.ts", "a/b/1.ts", "a/b/2.ts", "a/c/1.ts", "top.ts"];
    const folders = splitFolders(tree, 2);
    expect(folders.map((f) => f.path)).toEqual(["*", "a/*", "a/b", "a/c"]);
    for (const f of tree) expect(folders.filter((x) => covers(x.path, f))).toHaveLength(1);
  });
});

const at = "2026-12-28T06:00:00.000Z";
const folder = (path: string, page = "") =>
  StudioFolder.parse({
    path,
    files: 1,
    lines: 10,
    screens: page ? [{ name: page, at: `${path}/page.tsx:1` }] : [],
  });

describe("the areas of a product", () => {
  const outline = {
    apps: ["apps/web", "packages/ui"],
    code: [
      folder("apps/web/pay", "/pay"),
      folder("apps/web/users", "/users"),
      folder("packages/ui"),
    ],
    legacy: [folder("old/pay"), folder("old/users")],
  };
  const doc = StudioDoc.parse({ projectId: "p", createdAt: at, updatedAt: at });
  const answer = {
    areas: [
      {
        name: "Payments",
        summary: "",
        code: ["apps/web/pay", "apps/made-up"],
        legacy: ["old/pay"],
        live: ["nope"],
      },
      { name: "People", summary: "", code: ["apps/web"], legacy: ["old/users"], live: [] },
    ],
    apps: [{ app: "apps/web", legacy: ["old/pay", "old/users"] }],
  };

  it("keeps folders that exist, each in one area, and offers apps with pages of their own", () => {
    const areas = areasFrom(answer, outline, doc);
    expect(areas.map((a) => [a.kind, a.name, a.code, a.legacy])).toEqual([
      ["area", "Payments", ["apps/web/pay"], ["old/pay"]],
      ["area", "People", ["apps/web/users"], ["old/users"]],
      ["app", "apps/web", ["apps/web"], ["old/pay", "old/users"]],
    ]);
  });

  it("leaves an area the person changed as it is", () => {
    const mine = areasFrom(answer, outline, doc).map((a) =>
      a.name === "Payments" ? { ...a, code: ["apps/web/users"], edited: true } : a,
    );
    const again = areasFrom(answer, outline, { ...doc, areas: mine });
    expect(again.find((a) => a.name === "Payments")?.code).toEqual(["apps/web/users"]);
    expect(again.find((a) => a.name === "People")?.code).toEqual(["apps/web/pay"]);
  });

  it("shows a gap analysis only the area's capabilities and findings", () => {
    const code = (id: string, location: string) => ({
      id,
      sourceId: "code",
      location,
      claim: id,
      at,
    });
    const cap = (id: string, evidence: string[]) => ({ id, name: id, evidence });
    const full = StudioDoc.parse({
      ...doc,
      evidence: [code("e1", "apps/web/pay/a.tsx:3"), code("e2", "apps/web/users/b.tsx:9")],
      domains: [
        { id: "d1", name: "Money", capabilities: [cap("pay", ["e1"])] },
        { id: "d2", name: "Members", capabilities: [cap("users", ["e2"])] },
      ],
    });
    const area = areasFrom(answer, outline, doc)[0];
    if (!area) throw new Error("no area");
    expect([...areaCapabilities(full, area, [])]).toEqual(["pay"]);
    const seen = scopeDoc(full, area, []);
    expect(seen.domains.map((d) => d.name)).toEqual(["Money"]);
    expect(seen.evidence.map((e) => e.id)).toEqual(["e1"]);
  });
});

describe("calls to a system that isn't changing", () => {
  const contract = StudioContract.parse({
    id: "CT-LOANS-01",
    name: "Order valuation",
    system: "Valuation service",
    target: "POST /orders",
    fields: [
      { name: "status", type: "String", values: ["A", "C"], mapsFrom: "loan.status" },
      { name: "amount", type: "BigDecimal", mapsFrom: "loan.amount" },
    ],
  });
  const sent = (own: string, out: string | null, means: string | null = null) => ({
    own,
    sent: out,
    means,
    code: { path: "src/map.ts", line: 4 },
  });
  const now = (over: Partial<SentCall> = {}): SentCall => ({
    found: "yes",
    target: "POST https://val.example/orders",
    sameEndpoint: null,
    code: { path: "src/client.ts", line: 10 },
    need: [],
    fields: [
      {
        name: "status",
        type: "string",
        mapsFrom: "loan.state",
        sameValue: true,
        differs: "",
        code: null,
        values: [sent("ACTIVE", "A"), sent("CLOSED", "C")],
      },
      {
        name: "amount",
        type: "number",
        mapsFrom: "loan.amount",
        sameValue: true,
        differs: "",
        code: null,
        values: [],
      },
    ],
    ...over,
  });
  const results = (call: SentCall) =>
    Object.fromEntries(compareContract(contract, call).map((i) => [`${i.kind} ${i.subject}`, i]));
  const values = "enum Values of status sent to Valuation service";

  it("matches when the new app's own values are turned back into the old ones", () => {
    const got = results(now());
    expect(Object.values(got).map((i) => i.result)).toEqual(Array(4).fill("matches"));
    expect(got[values]?.values).toEqual([
      { legacy: "A", current: "ACTIVE", sent: "A", at: { path: "src/map.ts", line: 4 }, ok: true },
      { legacy: "C", current: "CLOSED", sent: "C", at: { path: "src/map.ts", line: 4 }, ok: true },
    ]);
  });

  it("reports a value sent unconverted, wrongly, never, or that the system doesn't know", () => {
    const say = (list: ReturnType<typeof sent>[]) => {
      const call = now();
      const field = call.fields[0];
      if (field) field.values = list;
      return results(call)[values];
    };
    expect(say([sent("A", "A"), sent("CLOSED", "CLOSED", "C")])?.currentSays).toContain(
      '"CLOSED" is sent where "C" is expected',
    );
    expect(say([sent("A", "A"), sent("CLOSED", null, "C")])?.currentSays).toContain(
      '"CLOSED" is never turned back into "C"',
    );
    expect(say([sent("A", "A")])?.currentSays).toContain('nothing is sent as "C"');
    expect(say([sent("A", "A"), sent("C", "C"), sent("NEW", "N")])).toMatchObject({
      result: "different",
      currentSays: expect.stringContaining('"N" is sent, which the system doesn\'t know'),
    });
    // Letter case counts: the other system compares it exactly.
    expect(say([sent("A", "a", "A"), sent("C", "C")])?.result).toBe("different");
    // Nothing found is something to look at, not proof of a fault.
    expect(say([])).toMatchObject({ result: "different", confidence: "low" });
  });

  it("reports another endpoint, type, name or source, and fields lost or added", () => {
    const call = now({ target: "PUT /orders" });
    call.fields = [
      {
        name: "Status",
        type: "string",
        mapsFrom: "",
        sameValue: true,
        differs: "",
        code: null,
        values: [sent("A", "A"), sent("C", "C")],
      },
      {
        name: "extra",
        type: "string",
        mapsFrom: "",
        sameValue: null,
        differs: "",
        code: null,
        values: [],
      },
    ];
    const got = results(call);
    expect(got["contract The call to POST /orders"]?.result).toBe("different");
    expect(got["field status sent to Valuation service"]?.currentSays).toContain(
      'sent as "Status"',
    );
    expect(got["field amount sent to Valuation service"]?.result).toBe("missing");
    // Cents sent as dollars is the same field with another value.
    const cents = now();
    const amount = cents.fields[1];
    if (amount) Object.assign(amount, { sameValue: false, differs: "dollars, not cents." });
    expect(results(cents)["field amount sent to Valuation service"]).toMatchObject({
      result: "different",
      currentSays: "In the new app its value isn't the same: dollars, not cents.",
    });
    // A wrong value is one difference, not one for the field as well.
    const status = now();
    const field = status.fields[0];
    if (field) Object.assign(field, { sameValue: false, values: [sent("A", "A")] });
    expect(results(status)["field status sent to Valuation service"]?.result).toBe("matches");
    expect(got["field extra sent to Valuation service"]?.result).toBe("different");
  });

  it("isn't compared once the person says the system changes too", () => {
    const feature = { id: "f", capabilityId: "c", contractIds: ["CT-LOANS-01"] };
    const features = [{ mod: { features: [feature], contracts: [contract] }, feature }] as never;
    expect(contractsOf(features, [])).toHaveLength(1);
    expect(contractsOf(features, ["valuation service"])).toHaveLength(0);
  });
});

describe("a fixed set of values inside the product", () => {
  const item = (values: { legacy: string | null; current: string | null }[]) =>
    settleItem("cap", {
      subject: "Loan status",
      kind: "enum",
      result: "different",
      legacy: null,
      current: null,
      legacySays: "",
      currentSays: "",
      confidence: "high",
      ruleId: null,
      values: values.map((v) => ({ ...v, at: null })),
    });

  it("may use new names, as long as each old value has a new one", () => {
    expect(item([{ legacy: "A", current: "ACTIVE" }]).result).toBe("matches");
    const lost = item([
      { legacy: "A", current: "ACTIVE" },
      { legacy: "S", current: null },
    ]);
    expect(lost).toMatchObject({ result: "different" });
    expect(lost.currentSays).toContain('"S"');
  });
});
