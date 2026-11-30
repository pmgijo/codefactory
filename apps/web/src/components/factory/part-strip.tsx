import {
  type AcceptRecord,
  criterionOwner,
  type FactoryAcceptanceDecisionRequest,
  type FactoryItem,
  type FactoryPlan,
  type PlanPart,
  planStopLine,
  unconfirmedCriteria,
} from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Wrench } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { SectionLabel } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useClient } from "@/lib/api";
import { factoryKeys } from "@/lib/factory";
import { cn } from "@/lib/utils";

/**
 * A planned feature's parts under its gate rail (§10.1 Parts): each part in build order with its
 * state, the review rounds it used and the head it was approved at; the feature's criteria with
 * the part that owns each and, after Accept, its verdict and evidence; where a stopped feature
 * stopped. While Accept waits on unverifiable criteria, the decision is here too.
 */

const MARK: Record<PlanPart["state"], { mark: string; label: string; tone: string }> = {
  approved: { mark: "✓", label: "approved", tone: "text-status-done" },
  review: { mark: "●", label: "review", tone: "text-status-running" },
  building: { mark: "●", label: "building", tone: "text-status-running" },
  next: { mark: "○", label: "next", tone: "text-muted-foreground" },
};

const VERDICT: Record<AcceptRecord["verdict"], { mark: string; label: string; tone: string }> = {
  met: { mark: "✓", label: "met", tone: "text-status-done" },
  not_met: { mark: "✗", label: "not met", tone: "text-status-failed" },
  unverifiable: { mark: "◇", label: "unverifiable", tone: "text-status-waiting" },
};

function PartRow({ part, n }: { part: PlanPart; n: number }) {
  const m = MARK[part.state];
  return (
    <div className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-baseline gap-2 px-3 py-1.5 text-[13px]">
      <span className="font-mono text-2xs text-muted-foreground">{part.id}</span>
      <span className="min-w-0">
        <span className="truncate">{part.title}</span>
        {part.kind === "fix" && (
          <span className="ml-1.5 text-2xs text-status-waiting">fix part</span>
        )}
        <span className="block truncate text-2xs text-muted-foreground">
          {part.criteria.join(", ")}
          {part.rounds > 0 && ` · ${part.rounds} revise round${part.rounds === 1 ? "" : "s"}`}
          {part.approvedHead && ` · at ${part.approvedHead.slice(0, 7)}`}
        </span>
      </span>
      <span className={cn("text-2xs whitespace-nowrap", m.tone)} title={`Part ${n}`}>
        {m.mark} {m.label}
      </span>
    </div>
  );
}

function criterionState(
  plan: FactoryPlan,
  id: string,
): { mark: string; label: string; tone: string } {
  const verdict = plan.accept?.criteria.find((c) => c.id === id);
  if (verdict) {
    if (verdict.verdict === "unverifiable" && verdict.confirmedAt) {
      return { mark: "✓", label: "confirmed", tone: "text-status-done" };
    }
    return VERDICT[verdict.verdict];
  }
  const owner = criterionOwner(plan, id);
  if (owner?.state === "approved")
    return { mark: "✓", label: "reviewed", tone: "text-status-done" };
  if (owner?.state === "review")
    return { mark: "●", label: "in review", tone: "text-status-running" };
  if (owner?.state === "building")
    return { mark: "●", label: "building", tone: "text-status-running" };
  return { mark: "○", label: "not built", tone: "text-muted-foreground" };
}

/** A person's decision on Accept's unverifiable criteria: confirm them, or ask for a fix part. */
function AcceptDecision({ item, projectId }: { item: FactoryItem; projectId: string }) {
  const client = useClient();
  const queryClient = useQueryClient();
  const [fixing, setFixing] = useState(false);
  const [text, setText] = useState("");
  const decide = useMutation({
    mutationFn: (req: FactoryAcceptanceDecisionRequest) =>
      client.factory.decideAcceptance(projectId, item.id, req),
    onSuccess: (_item, req) => {
      toast.success(
        req.decision === "confirm"
          ? "Confirmed: the pull request goes on to the merge checks"
          : "A fix part goes to the builder",
      );
      setFixing(false);
      setText("");
      void queryClient.invalidateQueries({ queryKey: factoryKeys.all });
    },
    onError: (e: Error) => {
      toast.error("Couldn't record your decision", { description: e.message });
      void queryClient.invalidateQueries({ queryKey: factoryKeys.all });
    },
  });
  const open = unconfirmedCriteria(item.plan?.accept);
  const note = text.trim();
  return (
    <div
      className="space-y-2 rounded-xl border border-status-waiting/35 bg-status-waiting/[0.06] p-3 text-[13px]"
      data-testid="accept-decision"
    >
      <p>
        <span className="font-medium">
          Accept couldn't verify {open.map((c) => c.id).join(", ")}.
        </span>
        <span className="text-muted-foreground">
          {" "}
          Read the evidence below, then confirm or ask for a fix part on the same pull request.
        </span>
      </p>
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          onClick={() => decide.mutate({ decision: "confirm" })}
          disabled={decide.isPending}
        >
          <Check /> Confirm
        </Button>
        <Button
          size="sm"
          variant={fixing ? "secondary" : "outline"}
          onClick={() => setFixing((v) => !v)}
          disabled={decide.isPending}
          aria-expanded={fixing}
        >
          <Wrench /> Ask for a fix
        </Button>
      </div>
      {fixing && (
        <div className="space-y-1.5">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={4_000}
            placeholder="What must the fix part do?"
            aria-label="What the fix part must do"
            className="min-h-16 text-[13px]"
            autoFocus
          />
          <Button
            size="sm"
            onClick={() => decide.mutate({ decision: "fix", note })}
            disabled={decide.isPending || !note}
          >
            Send to the builder
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * Ask for a revised plan of the parts not yet approved (§10.1 Plan revisions), with what should
 * change: shown while the parts are built, and called out when a part can't be built as planned.
 */
function RevisePlan({ item, projectId }: { item: FactoryItem; projectId: string }) {
  const client = useClient();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const ask = useMutation({
    mutationFn: (note: string) => client.factory.requestPlanRevision(projectId, item.id, { note }),
    onSuccess: () => {
      toast.success("Revision asked for: the agent proposes the remaining parts again");
      setOpen(false);
      setText("");
      void queryClient.invalidateQueries({ queryKey: factoryKeys.all });
    },
    onError: (e: Error) => {
      toast.error("Couldn't ask for a revision", { description: e.message });
      void queryClient.invalidateQueries({ queryKey: factoryKeys.all });
    },
  });
  const plan = item.plan;
  const blocked = plan?.blocked && !plan.revising ? plan.blocked : null;
  const note = text.trim();
  return (
    <div
      className={cn(
        "space-y-2 rounded-xl border p-3 text-[13px]",
        blocked ? "border-status-waiting/35 bg-status-waiting/[0.06]" : "border-border bg-card",
      )}
      data-testid="revise-plan"
    >
      {blocked && (
        <p>
          <span className="font-medium">
            Plan needs revising: {blocked.part} can't be built as planned.
          </span>{" "}
          <span className="text-muted-foreground">{blocked.reason}</span>
        </p>
      )}
      {plan?.revising ? (
        <p className="text-muted-foreground">
          A revision is asked for: the agent proposes the remaining parts again.
        </p>
      ) : (
        <Button
          size="sm"
          variant={blocked ? "default" : "outline"}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          <Wrench /> Revise the plan
        </Button>
      )}
      {open && (
        <div className="space-y-1.5">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={4_000}
            placeholder="What should change in the parts not yet built?"
            aria-label="What should change in the plan"
            className="min-h-16 text-[13px]"
            autoFocus
          />
          <Button size="sm" onClick={() => ask.mutate(note)} disabled={ask.isPending || !note}>
            Ask for a revision
          </Button>
        </div>
      )}
    </div>
  );
}

/** The part strip: nothing for work built in one go. */
export function PartStrip({ item, projectId }: { item: FactoryItem; projectId: string }) {
  const plan = item.plan;
  if (!plan || plan.parts.length === 0) return null;
  const stopped = item.stage === "failed" ? planStopLine(item) : null;
  const waiting = plan.accept?.state === "waiting" && item.stage === "verifying";
  return (
    <section className="space-y-2" data-testid="part-strip">
      <SectionLabel>
        Parts · {plan.parts.filter((p) => p.state === "approved").length} of {plan.parts.length}{" "}
        approved
      </SectionLabel>
      {stopped && (
        <p className="rounded-lg border border-status-failed/30 bg-status-failed/[0.06] px-3 py-2 text-2xs">
          {stopped}
        </p>
      )}
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {plan.parts.map((p, i) => (
          <PartRow key={p.id} part={p} n={i + 1} />
        ))}
      </div>
      {plan.revisions.map((r) => (
        <p key={r.at} className="text-2xs text-muted-foreground">
          Plan revised from {r.fromPart}
          {r.replaced.length > 0 && ` (replaced ${r.replaced.join(", ")})`}: {r.reason}
        </p>
      ))}
      {plan.phase === "building" && (item.stage === "building" || item.stage === "verifying") && (
        <RevisePlan item={item} projectId={projectId} />
      )}
      {waiting && <AcceptDecision item={item} projectId={projectId} />}
      <div
        className="overflow-hidden rounded-xl border border-border bg-card"
        data-testid="plan-criteria"
      >
        {plan.criteria.map((c) => {
          const s = criterionState(plan, c.id);
          const verdict = plan.accept?.criteria.find((v) => v.id === c.id);
          return (
            <div
              key={c.id}
              className="grid grid-cols-[2.5rem_minmax(0,1fr)_3rem_auto] items-baseline gap-2 border-b border-border px-3 py-1.5 text-[13px] last:border-b-0"
            >
              <span className="font-mono text-2xs text-muted-foreground">{c.id}</span>
              <span className="min-w-0">
                {c.text}
                {verdict && (
                  <span className="block text-2xs whitespace-pre-wrap text-muted-foreground">
                    {verdict.evidence}
                  </span>
                )}
              </span>
              <span className="font-mono text-2xs text-muted-foreground">
                {criterionOwner(plan, c.id)?.id ?? "—"}
              </span>
              <span className={cn("text-2xs whitespace-nowrap", s.tone)}>
                {s.mark} {s.label}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** The plan on the approval page: its parts, and the spend cap that will apply (§10.1 Plan). */
export function PlanSummary({ plan, cap }: { plan: FactoryPlan; cap: string | null }) {
  return (
    <div className="space-y-1.5" data-testid="plan-summary">
      <p className="font-medium">
        The plan: {plan.parts.length} parts, built one after another on one branch and merged as one
        pull request.
      </p>
      <ol className="list-decimal space-y-1 pl-5 text-[13px]">
        {plan.parts.map((p) => (
          <li key={p.id}>
            <span className="font-medium">{p.title}</span>{" "}
            <span className="text-2xs text-muted-foreground">({p.criteria.join(", ")})</span>
            <span className="block text-2xs text-muted-foreground">{p.summary}</span>
          </li>
        ))}
      </ol>
      {cap && <p className="text-2xs text-muted-foreground">Spend cap for this feature: {cap}.</p>}
    </div>
  );
}
