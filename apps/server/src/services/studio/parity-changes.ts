import { createHash, randomUUID } from "node:crypto";
import type {
  StudioChange,
  StudioDoc,
  StudioLegacyModule,
  StudioParityItem,
  StudioStory,
} from "@codefactory/contracts";
import { splitNewCapability } from "./changes";

/**
 * The parity check's results as changes for Review: a difference from the legacy app is a bug to
 * fix, a point only the legacy app covers is work to carry over, and a legacy feature that maps
 * to nothing in the new app is a new capability. A point the agent wasn't sure of comes as a bug
 * to check rather than a bug. Points the person already decided, and retired rules, stay out.
 */

const id = (...parts: string[]) =>
  createHash("sha1").update(parts.join("|")).digest("hex").slice(0, 24);

const story = (title: string, summary: string, criteria: string[], kind: StudioStory["kind"]) =>
  ({
    id: randomUUID(),
    title: title.slice(0, 300),
    summary: summary.slice(0, 4_000),
    acceptanceCriteria: criteria.filter(Boolean).map((c) => c.slice(0, 1_000)),
    status: "proposed",
    issue: null,
    handedAt: null,
    jira: null,
    factoryItemId: null,
    fromBrainstorm: false,
    evidence: [],
    kind,
  }) satisfies StudioStory;

export function parityChanges(
  doc: StudioDoc,
  inventory: StudioLegacyModule[],
  runId: string,
  base: (op: StudioChange["op"], domain: string, title: string) => StudioChange,
): StudioChange[] {
  const retired = new Set(
    inventory.flatMap((m) =>
      m.features.flatMap((f) => f.rules.filter((r) => r.status === "retired").map((r) => r.id)),
    ),
  );
  const decided = new Set(
    doc.changes.flatMap((c) => (c.status !== "pending" && c.parity ? [c.parity.id] : [])),
  );
  const out: StudioChange[] = [];
  for (const d of doc.domains)
    for (const cap of d.capabilities) {
      const check = doc.parity.find((p) => p.capabilityId === cap.id && p.status === "done");
      if (!check) continue;
      const open = check.items.filter(
        (i) => !decided.has(i.id) && !(i.ruleId && retired.has(i.ruleId)),
      );
      const bugs = open.filter(
        (i) => i.result === "different" || (i.result === "missing" && i.confidence === "low"),
      );
      for (const i of bugs) out.push(bug(base, d.name, cap.id, i));
      const missing = open.filter((i) => i.result === "missing" && i.confidence !== "low");
      if (missing.length === 0) continue;
      const epicId = id(cap.id, "carry-over");
      out.push({
        ...base("add-epic", d.name, `Add epic Carry over from the legacy app to ${cap.name}`),
        id: id(runId, epicId),
        capabilityId: cap.id,
        epicId,
        epic: {
          id: epicId,
          title: "Carry over from the legacy app",
          summary: "What the legacy app does here that this app doesn't yet.",
          source: { kind: "code", ref: null, label: "Parity check" },
          stories: missing.map((i) =>
            story(
              i.subject,
              i.legacySays,
              [`Works as the legacy app does: ${i.legacySays}${i.ruleId ? ` (${i.ruleId})` : ""}`],
              "story",
            ),
          ),
          jira: null,
          review: null,
          decision: null,
        },
        after: ["Carry over from the legacy app", ...missing.map((i) => `- ${i.subject}`)].join(
          "\n",
        ),
        why: `The legacy app does ${missing.length === 1 ? "this" : "these"}, and this app doesn't yet.`,
      });
    }
  // A legacy feature mapped to nothing here is a capability the new app doesn't have.
  const onMap = new Set(doc.domains.flatMap((d) => d.capabilities.map((c) => c.id)));
  for (const mod of inventory)
    for (const f of mod.features) {
      if (f.treatment === "retire" || (f.capabilityId && onMap.has(f.capabilityId))) continue;
      const capId = `legacy-${id(mod.module, f.id)}`;
      if (doc.changes.some((c) => c.capabilityId === capId && c.status !== "pending")) continue;
      const rules = f.rules.filter((r) => r.status !== "retired");
      const name = f.capabilityName || f.name;
      out.push(
        ...splitNewCapability({
          ...base("add-capability", "From the legacy app", `Add capability ${name}`),
          id: id(runId, capId),
          capabilityId: capId,
          capability: {
            id: capId,
            name,
            summary: f.summary,
            state: "missing",
            gap: {
              impact: "medium",
              line: "The legacy app does this; this app doesn't yet.",
              goalId: null,
            },
            decision: null,
            evidence: [],
            epics: rules.length
              ? [
                  {
                    id: id(capId, "carry-over"),
                    title: "Carry over from the legacy app",
                    summary: f.summary,
                    source: { kind: "code", ref: null, label: "Parity check" },
                    stories: rules.map((r) =>
                      story(r.statement, "", [`Works as the legacy app does (${r.id})`], "story"),
                    ),
                    jira: null,
                    review: null,
                    decision: null,
                  },
                ]
              : [],
          },
          after: [name, f.summary].filter(Boolean).join("\n"),
          why: "The legacy app does this, and nothing in this app does yet.",
        }),
      );
    }
  return out;
}

function bug(
  base: (op: StudioChange["op"], domain: string, title: string) => StudioChange,
  domain: string,
  capabilityId: string,
  i: StudioParityItem,
): StudioChange {
  const check = i.confidence === "low";
  return {
    ...base("add-bug", domain, `${check ? "Check" : "Fix"} ${i.subject}`),
    id: `bug-${i.id}`,
    capabilityId,
    story: story(
      i.subject,
      [
        i.legacySays && `The legacy app: ${i.legacySays}`,
        i.currentSays && `This app: ${i.currentSays}`,
      ]
        .filter(Boolean)
        .join("\n"),
      [`Works as the legacy app does: ${i.legacySays}${i.ruleId ? ` (${i.ruleId})` : ""}`],
      "bug",
    ),
    parity: i,
    why: check
      ? "The check wasn't sure this app differs; look at both sides before adding it."
      : "This app does it differently from the legacy app it replaces.",
  };
}
