import {
  type DiffRuleFinding,
  type GateResult,
  gateFails,
  type PrGatesResponse,
  type Session,
} from "@codefactory/contracts";
import { gateOutcome } from "@/components/factory/gates-standing";
import { headResults } from "@/lib/rail-steps";
import { cn } from "@/lib/utils";

/**
 * What was checked at a session's Gates step (§16.4): the standing in the gates' own words, each
 * `pr` gate of the head with how it ended, the diff rules' findings, and the turn gates' last run
 * before there is a pull request. Findings are allowed in the pull request panel.
 */

/** One gate's result: its name, how it ended, its command and the end of its output. */
export function GateResultView({ result: r }: { result: GateResult }) {
  return (
    <div data-testid="gate-result" data-status={r.status}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate font-medium">{r.name ?? r.command}</span>
        <span className={cn("shrink-0", gateFails(r) ? "text-status-failed" : "text-status-done")}>
          {gateOutcome(r)}
        </span>
      </div>
      <code className="block truncate font-mono text-3xs text-muted-foreground">{r.command}</code>
      {gateFails(r) && r.outputTail && (
        <pre
          className="mt-1.5 max-h-48 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-3xs whitespace-pre-wrap scroll-thin"
          data-testid="gate-result-output"
        >
          {r.outputTail}
        </pre>
      )}
    </div>
  );
}

function Results({ results }: { results: GateResult[] }) {
  return (
    <ul className="space-y-2">
      {results.map((r) => (
        <li key={`${r.source}:${r.command}`}>
          <GateResultView result={r} />
        </li>
      ))}
    </ul>
  );
}

function Findings({ findings, allowed }: { findings: DiffRuleFinding[]; allowed: Set<string> }) {
  return (
    <ul className="space-y-1.5">
      {findings.map((f) => (
        <li key={f.key} data-testid="gate-finding" data-allowed={allowed.has(f.key)}>
          <span className={cn("font-medium", !allowed.has(f.key) && "text-status-failed")}>
            {f.path}
            {f.line !== null && `:${f.line}`}
          </span>{" "}
          <span className="text-muted-foreground">
            {allowed.has(f.key) ? "allowed by you" : "not allowed yet"}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function SessionGatesDetail({
  session,
  gates,
}: {
  session: Session;
  gates: PrGatesResponse | null;
}) {
  const record = gates?.record ?? null;
  const head = record?.diffRules?.head ?? gates?.standing.head ?? null;
  const results = headResults(gates);
  const findings = record?.diffRules?.head === head ? (record?.diffRules?.findings ?? []) : [];
  const allowed = new Set((record?.allowances ?? []).map((a) => a.key));
  const last = session.checks?.lastRun;
  return (
    <div className="space-y-3 text-2xs" data-testid="session-gates-detail">
      {gates ? (
        <p data-testid="session-gates-standing">
          <span className="font-medium">{gates.standing.state}</span>
          {gates.standing.detail && (
            <span className="text-muted-foreground"> · {gates.standing.detail}</span>
          )}
        </p>
      ) : (
        <p className="text-muted-foreground" data-testid="session-gates-turns">
          {!session.checks?.untilPass
            ? "This session's Checks are off, so nothing runs after its turns."
            : last
              ? last.failing.length > 0
                ? `The last run failed: ${last.failing.join(", ")}.`
                : "The last run of its checks passed."
              : "Its checks haven't run yet."}
        </p>
      )}
      {results.length > 0 && (
        <section className="space-y-1.5 border-t border-border pt-3">
          <h3 className="font-medium">
            Pull request gates
            {head && (
              <span className="font-normal text-muted-foreground"> · head {head.slice(0, 7)}</span>
            )}
          </h3>
          <Results results={results} />
        </section>
      )}
      {findings.length > 0 && (
        <section className="space-y-1.5 border-t border-border pt-3">
          <h3 className="font-medium">Diff rules</h3>
          <Findings findings={findings} allowed={allowed} />
          <p className="text-muted-foreground">Allow a finding from the pull request panel.</p>
        </section>
      )}
    </div>
  );
}
