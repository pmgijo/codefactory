import { createHash } from "node:crypto";
import type {
  StudioContract,
  StudioLegacyModule,
  StudioParityItem,
  StudioUsage,
  StudioValueTrace,
} from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import { snippetOf } from "./code-confirm";
import { type CodeUnit, searchCodeAsync, wordsOf } from "./code-index";
import { someText, text, upTo } from "./lenient";
import type { StudioService } from "./studio-service";
import { fileText } from "./verify";

/**
 * Calls to systems that stay as they are, compared exactly. The legacy scan recorded what the
 * old app sends (`StudioContract`); an agent reads what the new code sends in the same call,
 * and the two are then compared here, field by field and value by value, by plain code. The new
 * app may use names and values of its own, as long as the code turns each into what the other
 * system expects: where it does is kept as a trace, and a value with no way back is a difference.
 */

const FILES = 8;
const TOTAL_CHARS = 72_000;

const Place = z
  .object({ path: someText(1_000), line: z.int().positive().nullable().catch(null) })
  .nullable()
  .catch(null)
  .default(null);

/** Text an agent may leave out or answer as null; either reads as empty. */
const orEmpty = (max: number) => z.preprocess((v) => v ?? "", text(max));

export const Sent = z.object({
  /** Whether the code given makes this call at all. */
  found: z.enum(["yes", "no", "unsure"]).catch("unsure"),
  target: orEmpty(500),
  sameEndpoint: z.boolean().nullable().catch(null).default(null),
  code: Place,
  fields: upTo(
    z.object({
      name: someText(200),
      type: orEmpty(100),
      mapsFrom: orEmpty(300),
      /** Whether the value comes from the same thing as in the old app; null when unclear. */
      sameValue: z.boolean().nullable().catch(null).default(null),
      /** What makes it another value, when it is. */
      differs: orEmpty(300),
      code: Place,
      values: upTo(
        z.object({
          own: orEmpty(200),
          sent: text(200).nullable().catch(null).default(null),
          means: text(200).nullable().catch(null).default(null),
          code: Place,
        }),
        80,
      ).default([]),
    }),
    100,
  ).default([]),
  need: upTo(someText(200), 4).default([]),
});
export type SentCall = z.infer<typeof Sent>;

const SYSTEM =
  "You read code and record exactly what it sends to another system. Answer with one JSON object and nothing else.";

/** The system a contract calls, for the person to say whether it changes. */
export const systemOf = (c: StudioContract) => c.system || c.name;

/** The contracts of the legacy features under one capability, of systems that stay as they are. */
export function contractsOf(
  features: { mod: StudioLegacyModule; feature: StudioLegacyModule["features"][number] }[],
  changedSystems: string[],
): StudioContract[] {
  const changed = new Set(changedSystems.map((s) => s.toLowerCase()));
  const out = new Map<string, StudioContract>();
  for (const { mod, feature } of features) {
    const named = new Set(mod.features.flatMap((f) => f.contractIds));
    for (const c of mod.contracts) {
      // A call no feature claims still has to be right: it goes with the module's first feature.
      const mine =
        feature.contractIds.includes(c.id) ||
        (!named.has(c.id) && mod.features.find((f) => f.capabilityId)?.id === feature.id);
      if (mine && !changed.has(systemOf(c).toLowerCase())) out.set(c.id, c);
    }
  }
  return [...out.values()];
}

const familyOf = (type: string): string | null => {
  const t = type.toLowerCase();
  if (/bool/.test(t)) return "yes or no";
  if (/date|time|instant/.test(t)) return "date";
  if (/int|long|short|decimal|double|float|number|money|numeric/.test(t)) return "number";
  if (/list|array|\[\]|set</.test(t)) return "list";
  if (/string|text|char|enum|uuid|guid/.test(t)) return "text";
  return null;
};

const routeOf = (target: string) => {
  const m = /\b(GET|POST|PUT|PATCH|DELETE)\s+(\S+)/i.exec(target);
  if (!m) return null;
  const path = (m[2] ?? "")
    .replace(/^https?:\/\/[^/]+/, "")
    .replace(/[?#].*$/, "")
    .replace(/\/$/, "")
    .replace(/\{[^}]*\}|:\w+|\$\{[^}]*\}/g, "{}");
  return `${m[1]?.toUpperCase()} ${path}`;
};

/** One enum, value by value: what the other system expects, and what the new app sends for it. */
export function traceValues(
  expected: string[],
  sent: SentCall["fields"][number]["values"],
): StudioValueTrace[] {
  const used = new Set<number>();
  const out: StudioValueTrace[] = expected.map((legacy) => {
    let i = sent.findIndex((v) => v.sent === legacy);
    if (i < 0) i = sent.findIndex((v, n) => !used.has(n) && v.means === legacy);
    const v = sent[i];
    if (v) used.add(i);
    return {
      legacy,
      current: v?.own || null,
      sent: v?.sent ?? null,
      at: v?.code ?? null,
      ok: v?.sent === legacy,
    };
  });
  // Several of the new app's own values may be sent as one: each is traced.
  sent.forEach((v, i) => {
    if (used.has(i)) return;
    const known = v.sent !== null && expected.includes(v.sent);
    out.push({
      legacy: known ? v.sent : null,
      current: v.own || null,
      sent: v.sent,
      at: v.code,
      ok: known,
    });
  });
  return out;
}

/** What is wrong with a trace, in words; "" when every value finds its way. */
export function traceProblems(trace: StudioValueTrace[]): string {
  return trace
    .filter((t) => !t.ok)
    .map((t) =>
      t.legacy === null
        ? t.sent === null
          ? `"${t.current}" is never turned into a value the system knows`
          : `"${t.sent}" is sent, which the system doesn't know`
        : t.sent === null
          ? t.current
            ? `"${t.current}" is never turned back into "${t.legacy}"`
            : `nothing is sent as "${t.legacy}"`
          : `"${t.sent}" is sent where "${t.legacy}" is expected`,
    )
    .join("; ");
}

/** The legacy call and the new one, compared exactly. */
export function compareContract(contract: StudioContract, now: SentCall): StudioParityItem[] {
  const system = systemOf(contract);
  const make = (
    kind: StudioParityItem["kind"],
    subject: string,
    over: Partial<StudioParityItem>,
  ): StudioParityItem => ({
    id: createHash("sha1").update(`${contract.id}|${kind}|${subject}`).digest("hex").slice(0, 16),
    subject: subject.slice(0, 300),
    kind,
    searched: null,
    wide: false,
    chunk: null,
    unsure: null,
    result: "matches",
    legacy: contract.code,
    current: now.code,
    legacySays: "",
    currentSays: "",
    confidence: "high",
    ruleId: null,
    system,
    contractId: contract.id,
    values: [],
    ...over,
  });
  const call = `The call to ${contract.target || contract.name}`;
  if (now.found !== "yes")
    return [
      make("contract", call, {
        result: "missing",
        current: null,
        confidence: now.found === "no" ? "medium" : "low",
        legacySays: `Calls ${contract.target || contract.name}${contract.fields.length ? ` with ${contract.fields.map((f) => f.name).join(", ")}` : ""}.`,
      }),
    ];
  const was = routeOf(contract.target);
  const is = routeOf(now.target);
  const sameEndpoint = was && is ? was === is : now.sameEndpoint;
  const items = [
    make("contract", call, {
      result: sameEndpoint === false ? "different" : "matches",
      confidence: sameEndpoint === null ? "medium" : "high",
      legacySays: `Calls ${contract.target || contract.name}.`,
      currentSays: `Calls ${now.target || "the same endpoint"}.`,
    }),
  ];
  const mine = new Map(now.fields.map((f) => [f.name, f]));
  const loose = new Map(now.fields.map((f) => [f.name.toLowerCase(), f]));
  const seen = new Set<string>();
  for (const f of contract.fields) {
    const n = mine.get(f.name) ?? loose.get(f.name.toLowerCase());
    const subject = `${f.name} sent to ${system}`;
    const legacySays = [f.type, f.mapsFrom && `from ${f.mapsFrom}`].filter(Boolean).join(", ");
    if (!n) {
      items.push(make("field", subject, { result: "missing", legacySays, current: null }));
      continue;
    }
    seen.add(n.name);
    const a = familyOf(f.type);
    const b = familyOf(n.type);
    const values = f.values.length > 0 ? traceValues(f.values, n.values) : [];
    const problems = traceProblems(values);
    // Wrong values are said once, with the values.
    const faulty = n.values.length > 0 && Boolean(problems);
    const wrong = [
      n.name !== f.name && `it is sent as "${n.name}"`,
      a && b && a !== b && `it is sent as ${n.type}`,
      n.sameValue === false &&
        !faulty &&
        `its value isn't the same: ${n.differs.replace(/\.$/, "") || `it comes from ${n.mapsFrom || "something else"}`}`,
    ].filter(Boolean);
    items.push(
      make("field", subject, {
        result: wrong.length ? "different" : "matches",
        current: n.code ?? now.code,
        confidence: wrong.length === 0 && n.sameValue === null ? "medium" : "high",
        legacySays,
        currentSays: wrong.length
          ? `In the new app ${wrong.join(", and ")}.`
          : [n.type, n.mapsFrom && `from ${n.mapsFrom}`].filter(Boolean).join(", "),
      }),
    );
    if (f.values.length === 0) continue;
    items.push(
      make("enum", `Values of ${f.name} sent to ${system}`, {
        result: problems ? "different" : "matches",
        current: n.code ?? now.code,
        // With no value found in the new code there is nothing to say it is wrong either.
        confidence: n.values.length === 0 ? "low" : "high",
        legacySays: `Sends ${f.values.join(", ")}.`.slice(0, 1_000),
        currentSays: (n.values.length === 0
          ? "The values it can send weren't found in the code."
          : problems
            ? `In the new app ${problems}.`
            : "Every value is sent as the system expects."
        ).slice(0, 1_000),
        values,
      }),
    );
  }
  for (const f of now.fields)
    if (!seen.has(f.name))
      items.push(
        make("field", `${f.name} sent to ${system}`, {
          result: "different",
          confidence: "medium",
          current: f.code ?? now.code,
          legacySays: "The old app doesn't send this field.",
          currentSays: [f.type, f.mapsFrom && `from ${f.mapsFrom}`].filter(Boolean).join(", "),
        }),
      );
  return items;
}

function prompt(contract: StudioContract, legacy: string, files: Map<string, string>): string {
  return [
    `The old version of this product calls another system, "${systemOf(contract)}", which isn't changing. Find the same call in the new app's code below and record exactly what it sends.`,
    "",
    '- "found": "yes" when this code makes the call, "no" when the files that would make it are here and don\'t, "unsure" when it may be in files not shown.',
    '- "target": the method and path or queue it calls, as "POST /orders". "sameEndpoint": whether it is the same one as below, or null when unclear.',
    '- "fields": every field of the payload as it leaves this app, with its name exactly as sent (after any renaming or serialising), "type", "mapsFrom" (where the value comes from here), "differs" (for the same record, what the other system would receive that isn\'t exactly what it got from the old version: another source, unit, scale, rounding, format, or handling of empty ones; empty when nothing. How the code reads it, such as a getter or a property, is no difference, and how a value of a fixed set is spelled goes under "values"), "sameValue" (false when what you wrote under "differs" would reach the other system, true when it gets the same, null when unclear) and "code" {"path", "line"}.',
    '- "values", for a field with a fixed set of values: one entry for each value the new app uses: "own" (its own value), "sent" (the value that really goes out, after any conversion in the code; null when the code never converts it to one), "means" (the old version\'s value it stands for, or null) and "code" {"path", "line"} of the line that converts or sends it. Copy values exactly, letter case included.',
    '- "need": up to 4 files, functions or types not shown that would settle it, such as the mapper or the enum.',
    "Record what the code does, never what it should do.",
    "",
    'Answer as {"found", "target", "sameEndpoint", "code", "fields": [{"name", "type", "mapsFrom", "differs", "sameValue", "code", "values": [{"own", "sent", "means", "code"}]}], "need": []}.',
    "",
    "## The call in the old version",
    `${contract.name}: ${contract.target}`,
    ...contract.fields.map(
      (f) =>
        `- ${f.name}${f.type ? ` (${f.type})` : ""}${f.values.length ? `, one of: ${f.values.join(", ")}` : ""}${f.mapsFrom ? `, from ${f.mapsFrom}` : ""}`,
    ),
    legacy ? `\n### Its code\n${legacy}` : "",
    "",
    "## The new app's code (line numbers before each |)",
    [...files].map(([p, t]) => `### ${p}\n${t}`).join("\n") || "No file looks close.",
  ].join("\n");
}

/** Compare one contract with the new code. */
export async function checkContract(
  studio: StudioService,
  projectId: string,
  roots: { current: string; legacy: string },
  contract: StudioContract,
  units: CodeUnit[],
  onUsage: (u: StudioUsage) => void = () => {},
  /** Ask again even where an answer is saved (the person's Recompare). */
  fresh = false,
): Promise<{ ok: true; items: StudioParityItem[] } | { ok: false; error: string }> {
  const files = new Map<string, string>();
  let chars = 0;
  const add = (ref: string) => {
    const f = fileText(roots.current, ref);
    if (!f || files.has(f.path) || files.size >= FILES * 2) return;
    if (chars + f.text.length > TOTAL_CHARS) return;
    files.set(f.path, f.text);
    chars += f.text.length;
  };
  const about = [
    systemOf(contract),
    contract.name,
    contract.target,
    ...contract.fields.flatMap((f) => [f.name, ...f.values]),
  ].join(" ");
  // The searches read a few files at a time, so the server keeps answering; same results.
  for (const h of (await searchCodeAsync(roots.current, units, wordsOf(about, 16))).slice(0, FILES))
    add(h.at);
  const at = contract.code ? `${contract.code.path}:${contract.code.line ?? 1}` : "";
  const legacy = at ? snippetOf(roots.legacy, at) : "";
  const ask = () =>
    askJson(studio, projectId, "studio.contract", SYSTEM, prompt(contract, legacy, files), Sent, {
      onUsage,
      reuse: true,
      fresh,
    });
  let asked = await ask();
  // A converter or an enum in a file of its own: looked up once, then asked again.
  if (asked.ok && asked.data.need.length > 0) {
    const had = files.size;
    for (const need of asked.data.need) {
      add(need);
      for (const h of (await searchCodeAsync(roots.current, units, [need.toLowerCase()])).slice(
        0,
        2,
      ))
        add(h.at);
    }
    if (files.size > had) asked = await ask();
  }
  return asked.ok
    ? { ok: true, items: compareContract(contract, asked.data) }
    : { ok: false, error: asked.error };
}
