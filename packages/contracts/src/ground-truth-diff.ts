import type { ProjectFacts } from "./ground-truth";

/**
 * The facts as lines, for the page, the surveyor's brief and what changed between two scans
 * (§12.8). Pure, so the server and the UI's mock agree.
 */

/** The facts as labelled lines, the form `diffFacts` compares and the page lists. */
export function factLines(facts: ProjectFacts): Map<string, string> {
  const out = new Map<string, string>();
  for (const l of facts.languages) out.set(`Language ${l.name}`, l.source.path);
  if (facts.typescript) {
    const t = facts.typescript;
    out.set(
      "TypeScript",
      [t.resolved, t.declared && `declared ${t.declared}`].filter(Boolean).join(", "),
    );
  }
  for (const p of facts.packageManagers) {
    out.set(`Package manager ${p.name} (${p.source.path})`, p.version ?? "present");
  }
  if (facts.workspaces) {
    out.set("Workspace", `${facts.workspaces.tool}: ${facts.workspaces.patterns.join(", ")}`);
    for (const p of facts.workspaces.packages) out.set(`Package ${p.path}`, p.name ?? "(unnamed)");
  }
  for (const s of facts.scripts) out.set(`Script ${s.name} (${s.package})`, s.command);
  for (const t of facts.tools) out.set(`Tool ${t.tool} (${t.role})`, t.config ?? t.source.path);
  for (const wf of facts.ci) {
    for (const j of wf.jobs) out.set(`CI ${wf.workflow} job ${j.id}`, j.runs.join(" && "));
  }
  for (const t of facts.testLocations) out.set(`Tests ${t.pattern}`, t.source.path);
  return out;
}

/** What changed from `before` to `after`, in a stable order: removed, changed, added. */
export function diffFacts(
  before: ProjectFacts,
  after: ProjectFacts,
): Array<{
  kind: "added" | "removed" | "changed";
  fact: string;
  before: string | null;
  after: string | null;
}> {
  const a = factLines(before);
  const b = factLines(after);
  const out: ReturnType<typeof diffFacts> = [];
  for (const [k, v] of [...a].sort(([x], [y]) => x.localeCompare(y))) {
    const now = b.get(k);
    if (now === undefined) out.push({ kind: "removed", fact: k, before: v, after: null });
    else if (now !== v) out.push({ kind: "changed", fact: k, before: v, after: now });
  }
  for (const [k, v] of [...b].sort(([x], [y]) => x.localeCompare(y))) {
    if (!a.has(k)) out.push({ kind: "added", fact: k, before: null, after: v });
  }
  return out;
}
