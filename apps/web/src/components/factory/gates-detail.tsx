import {
  ALLOWANCE_REASON_MAX,
  type DiffRuleFinding,
  type FactoryItem,
  type GateResult,
  gateFails,
} from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useClient } from "@/lib/api";
import { factoryKeys } from "@/lib/factory";
import { ago, duration } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  canAllow,
  DIFF_RULE_LABEL,
  type FindingRow,
  gateOutcome,
  gatesDetail,
} from "./gates-standing";

/**
 * What was checked at a factory item's Gates step (§10.1, Gates on the pull request): each gate
 * command with how it ended and the end of its output, the diff rules' findings, and the
 * allowances a person recorded. A finding without one can be allowed here, with a reason; only a
 * person can.
 */

function GateRow({ result }: { result: GateResult }) {
  const failed = gateFails(result);
  return (
    <li className="space-y-1" data-testid="gate-result" data-status={result.status}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate font-medium">
          {result.name ?? result.command}
          {result.source === "audit" && (
            <span className="font-normal text-muted-foreground"> · audit</span>
          )}
        </span>
        <span
          className={cn(
            "shrink-0",
            failed
              ? "text-status-failed"
              : result.status === "passed"
                ? "text-status-done"
                : "text-status-waiting",
          )}
        >
          {gateOutcome(result)}
          {result.durationMs !== undefined && (
            <span className="text-muted-foreground"> · {duration(result.durationMs)}</span>
          )}
        </span>
      </div>
      <code className="block truncate font-mono text-3xs text-muted-foreground">
        {result.command}
      </code>
      {result.carriedFrom && (
        <p className="text-3xs text-muted-foreground">
          Carried over from {result.carriedFrom.slice(0, 7)}: this head only merged the default
          branch in.
        </p>
      )}
      {result.status !== "passed" && result.outputTail && (
        <pre className="max-h-40 overflow-auto scroll-thin rounded-md bg-surface p-2 font-mono text-3xs whitespace-pre-wrap">
          {result.outputTail}
        </pre>
      )}
    </li>
  );
}

/** Allow one finding: a required reason, then it is recorded as the person's. */
function AllowFinding({
  finding,
  item,
  projectId,
}: {
  finding: DiffRuleFinding;
  item: FactoryItem;
  projectId: string;
}) {
  const client = useClient();
  const queryClient = useQueryClient();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const allow = useMutation({
    mutationFn: () =>
      client.factory.allowFinding(projectId, item.id, { key: finding.key, reason: reason.trim() }),
    onSuccess: () => {
      toast.success("Finding allowed", {
        description: "If this merges automatically, it is set aside for a spot-check.",
      });
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: factoryKeys.all });
    },
    onError: (e: Error) => {
      toast.error("Couldn't allow the finding", { description: e.message });
      // Removed, changed or allowed meanwhile: show it as it is now.
      void queryClient.invalidateQueries({ queryKey: factoryKeys.all });
    },
  });
  if (!open) {
    return (
      <Button size="xs" variant="outline" onClick={() => setOpen(true)}>
        Allow
      </Button>
    );
  }
  const ready = reason.trim().length > 0 && !allow.isPending;
  return (
    <form
      className="w-full space-y-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) allow.mutate();
      }}
    >
      <label htmlFor={id} className="block text-3xs text-muted-foreground">
        Why is this one all right? It covers this exact line only.
      </label>
      <Textarea
        id={id}
        value={reason}
        maxLength={ALLOWANCE_REASON_MAX}
        onChange={(e) => setReason(e.target.value)}
        rows={2}
        className="text-2xs"
        autoFocus
        required
      />
      <div className="flex gap-1.5">
        <Button type="submit" size="xs" disabled={!ready}>
          {allow.isPending ? "Allowing…" : "Allow this finding"}
        </Button>
        <Button type="button" size="xs" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function FindingItem({
  row,
  item,
  projectId,
}: {
  row: FindingRow;
  item: FactoryItem;
  projectId: string;
}) {
  const { finding, allowance } = row;
  return (
    <li
      className="space-y-1"
      data-testid="gate-finding"
      data-allowed={allowance ? "true" : "false"}
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className={cn("font-medium", !allowance && "text-status-failed")}>
          {DIFF_RULE_LABEL[finding.rule]}
        </span>
        <code className="min-w-0 truncate font-mono text-3xs text-muted-foreground">
          {finding.path}
          {finding.line !== null && `:${finding.line}`}
        </code>
      </div>
      {finding.text && (
        <pre className="overflow-x-auto scroll-thin rounded-md bg-surface p-2 font-mono text-3xs">
          {finding.text}
        </pre>
      )}
      {allowance ? (
        <p className="text-3xs text-muted-foreground" data-testid="gate-allowance">
          <span className="text-status-done">Allowed by you</span> {ago(allowance.at)}:{" "}
          {allowance.reason}
        </p>
      ) : (
        canAllow(item) && <AllowFinding finding={finding} item={item} projectId={projectId} />
      )}
    </li>
  );
}

export function GatesDetailView({ item, projectId }: { item: FactoryItem; projectId: string }) {
  const d = gatesDetail(item);
  const check = (name: "gates" | "diff_rules") => item.checks.find((c) => c.name === name);
  const gates = check("gates");
  const rules = check("diff_rules");
  return (
    <div className="space-y-3 text-2xs" data-testid="gates-detail">
      <section className="space-y-1.5">
        <h3 className="font-medium">
          Pull request gates
          {d.head && (
            <span className="font-normal text-muted-foreground"> · head {d.head.slice(0, 7)}</span>
          )}
        </h3>
        {d.results.length > 0 ? (
          <ul className="space-y-2.5">
            {d.results.map((r) => (
              <GateRow key={`${r.source}:${r.command}`} result={r} />
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">
            {gates?.detail ?? "No gate has run on this pull request yet."}
          </p>
        )}
        {d.results.length > 0 && gates?.state === "pending" && gates.detail && (
          <p className="text-muted-foreground">{gates.detail}</p>
        )}
      </section>
      <section className="space-y-1.5 border-t border-border pt-3">
        <h3 className="font-medium">Diff rules</h3>
        {d.findings.length > 0 ? (
          <ul className="space-y-2.5">
            {d.findings.map((row) => (
              <FindingItem key={row.finding.key} row={row} item={item} projectId={projectId} />
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">
            {d.exactRevert
              ? "An exact revert: it restores lines that were reviewed before."
              : rules?.state === "pass"
                ? "Nothing found in the pull request's own lines."
                : (rules?.detail ?? "The pull request's changed lines haven't been read yet.")}
          </p>
        )}
        {d.partial && (
          <p className="text-status-waiting">
            Only part of the change was read: GitHub cut the list short.
          </p>
        )}
        {d.unchecked.length > 0 && (
          <p className="text-muted-foreground">
            Not read (no patch from GitHub): {d.unchecked.slice(0, 5).join(", ")}
            {d.unchecked.length > 5 && ` and ${d.unchecked.length - 5} more`}
          </p>
        )}
      </section>
    </div>
  );
}
