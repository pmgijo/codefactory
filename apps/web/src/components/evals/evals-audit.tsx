import { type EvalCause, type EvalRun, type EvalSample, verdictOf } from "@codefactory/contracts";
import { Panel } from "./evals-parts";

/**
 * The compare audit of a run, the way a person would lay it out: each capability with how many
 * verdicts were right, partly right or wrong; why the wrong ones went wrong; and the gaps the
 * audit confirmed are real. What to fix sits beside it.
 */

const CAUSE: Record<EvalCause, string> = {
  "narrow-search": "Looked in too few places",
  "replaced-call": "Compared a call done another way",
  "wrong-old-reference": "Cited the wrong old code",
  "weak-evidence": "Weak evidence (folder, test or no file)",
  "guessed-count": "Guessed a number",
  vague: "Too vague to check",
  other: "Other",
};

export function AuditPanel({ run }: { run: EvalRun }) {
  const samples = run.samples.filter((s) => s.check === "audit");
  if (samples.length === 0) return null;
  const groups = new Map<string, EvalSample[]>();
  for (const s of samples)
    groups.set(s.group ?? "Other", [...(groups.get(s.group ?? "Other") ?? []), s]);
  const right = (l: EvalSample[]) => l.filter((s) => verdictOf(s) === "right").length;
  const partly = (l: EvalSample[]) => l.filter((s) => verdictOf(s) === "wrong" && s.partly).length;
  const wrong = (l: EvalSample[]) => l.filter((s) => verdictOf(s) === "wrong" && !s.partly).length;
  const causes = new Map<EvalCause, number>();
  for (const s of samples)
    if (verdictOf(s) === "wrong")
      causes.set(s.cause ?? "other", (causes.get(s.cause ?? "other") ?? 0) + 1);
  const confirmed = samples.filter(
    (s) => verdictOf(s) === "right" && /^(Missing|Different)/.test(s.claim),
  );
  const rows = [...groups.entries()];
  return (
    <Panel
      title="Compare audit: a second agent re-checks the compare (not your verdicts)"
      testId="evals-audit"
    >
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-2xs text-muted-foreground">
            <th className="py-1.5 pl-4 font-normal">Capability</th>
            <th className="py-1.5 font-normal">Checked</th>
            <th className="py-1.5 font-normal">Right</th>
            <th className="py-1.5 font-normal">Partly right</th>
            <th className="py-1.5 pr-4 font-normal">Wrong</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border tabular-nums">
          {rows.map(([name, l]) => (
            <tr key={name}>
              <td className="py-1.5 pl-4">{name}</td>
              <td className="py-1.5">{l.length}</td>
              <td className="py-1.5 text-status-done">{right(l)}</td>
              <td className="py-1.5 text-amber-600 dark:text-amber-400">{partly(l)}</td>
              <td className="py-1.5 pr-4 text-status-failed">{wrong(l)}</td>
            </tr>
          ))}
          <tr className="font-medium">
            <td className="py-1.5 pl-4">All</td>
            <td className="py-1.5">{samples.length}</td>
            <td className="py-1.5">{right(samples)}</td>
            <td className="py-1.5">{partly(samples)}</td>
            <td className="py-1.5 pr-4">{wrong(samples)}</td>
          </tr>
        </tbody>
      </table>
      {causes.size > 0 && (
        <div className="border-t border-border px-4 py-2">
          <p className="mb-1 text-2xs font-semibold text-muted-foreground">
            Why verdicts went wrong
          </p>
          <ul className="space-y-0.5 text-xs">
            {[...causes.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([c, k]) => (
                <li key={c} className="flex gap-2">
                  <span className="w-8 text-right tabular-nums text-muted-foreground">{k}</span>
                  {CAUSE[c]}
                </li>
              ))}
          </ul>
        </div>
      )}
      {confirmed.length > 0 && (
        <div className="border-t border-border px-4 py-2">
          <p className="mb-1 text-2xs font-semibold text-muted-foreground">
            Gaps the audit confirmed are real
          </p>
          <ul className="space-y-0.5 text-xs">
            {confirmed.slice(0, 12).map((s) => (
              <li key={s.id}>
                {s.subject}
                {s.oldAt && (
                  <span className="ml-1 font-mono text-2xs text-muted-foreground">{s.oldAt}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}
