import type { StudioChange, StudioView } from "@codefactory/contracts";
import { Check, ChevronRight, MessagesSquare, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { time } from "./source-rows";
import {
  DEBATER_LABEL,
  EvidenceChips,
  evidenceFrom,
  pendingChanges,
  usageText,
} from "./synth-bits";

/**
 * Review changes: everything syntheses (and drafted signals) propose to the map, waiting on the
 * person. Each row says what changes; opened, it shows what it was and what it becomes, why the
 * panel proposed it, the evidence behind it and the debate that led there. Accept applies it,
 * Reject drops it; nothing on the map changes otherwise.
 */

const OP_LABEL: Record<StudioChange["op"], string> = {
  "add-capability": "New capability",
  "edit-capability": "Update",
  "merge-capabilities": "Merge",
  "add-epic": "New epic",
  "add-story": "New story",
  "edit-story": "Reword",
  conflict: "Conflict",
  dispute: "Needs your decision",
};

function Before({ change }: { change: StudioChange }) {
  if (!change.before && !change.after) return null;
  return (
    <div className={cn("grid gap-2", change.before && "sm:grid-cols-2")}>
      {change.before && (
        <div className="min-w-0">
          <p className="text-3xs font-semibold tracking-wider text-muted-foreground uppercase">
            Now
          </p>
          <pre className="whitespace-pre-wrap rounded-md border border-border bg-muted/30 px-2.5 py-2 font-sans text-2xs text-muted-foreground">
            {change.before}
          </pre>
        </div>
      )}
      {change.after && (
        <div className="min-w-0">
          <p className="text-3xs font-semibold tracking-wider text-muted-foreground uppercase">
            {change.before ? "Becomes" : "Adds"}
          </p>
          <pre className="whitespace-pre-wrap rounded-md border border-border bg-card px-2.5 py-2 font-sans text-2xs">
            {change.after}
          </pre>
        </div>
      )}
    </div>
  );
}

function ChangeRow({
  projectId,
  view,
  change,
  onShowDebate,
}: {
  projectId: string;
  view: StudioView;
  change: StudioChange;
  onShowDebate: (change: StudioChange) => void;
}) {
  const [open, setOpen] = useState(false);
  const decide = useStudioAction(
    projectId,
    (c, id, req: { decision: "accept" | "reject"; pick?: string | null }) =>
      c.studio.decideChanges(id, {
        ids: [change.id],
        decision: req.decision,
        pick: req.pick ?? null,
      }),
  );
  const pending = change.status === "pending";
  const doc = view.doc;
  const debate = view.doc.scans.find((s) => s.id === change.runId)?.debate ?? [];
  const behind = debate.filter((t) => change.debate.includes(t.id) && t.step !== "draft");
  return (
    <li className="border-b border-border" data-testid="studio-change">
      <div className="flex min-h-10 items-center gap-2 px-5 py-1.5 text-[13px]">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <ChevronRight
            className={cn(
              "size-3 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-90",
            )}
          />
          <span
            className={cn(
              "shrink-0 rounded-[4px] border px-1.5 text-3xs font-medium",
              change.op === "conflict" || change.op === "dispute"
                ? "border-status-waiting/50 text-status-waiting"
                : "border-border text-muted-foreground",
            )}
          >
            {OP_LABEL[change.op]}
          </span>
          <span className="min-w-0 truncate">{change.title}</span>
          {change.domain && (
            <span className="shrink-0 truncate text-2xs text-muted-foreground">
              {change.domain}
            </span>
          )}
        </button>
        {pending ? (
          change.op === "conflict" || change.op === "dispute" ? (
            <Button size="xs" variant="ghost" onClick={() => setOpen(true)}>
              Pick a side
            </Button>
          ) : (
            <>
              <Button
                size="xs"
                variant="ghost"
                aria-label={`Reject ${change.title}`}
                disabled={decide.isPending}
                onClick={() => decide.mutate({ decision: "reject" })}
              >
                <X /> Reject
              </Button>
              <Button
                size="xs"
                variant="outline"
                aria-label={`Accept ${change.title}`}
                disabled={decide.isPending}
                onClick={() => decide.mutate({ decision: "accept" })}
              >
                <Check /> Accept
              </Button>
            </>
          )
        ) : (
          <span
            className={cn(
              "shrink-0 text-2xs",
              change.status === "accepted" ? "text-status-done" : "text-muted-foreground",
            )}
          >
            {change.status === "accepted" ? "Accepted" : "Rejected"}
          </span>
        )}
      </div>
      {open && (
        <div className="space-y-2.5 pr-5 pb-3 pl-10 text-xs">
          {change.op === "dispute" ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {change.positions.map((p) => (
                <div key={p.who} className="space-y-1.5 rounded-md border border-border px-3 py-2">
                  <p className="text-2xs font-medium text-muted-foreground">
                    {DEBATER_LABEL[p.who]}
                  </p>
                  <p>{p.says}</p>
                  {pending && (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={decide.isPending}
                      onClick={() => decide.mutate({ decision: "accept", pick: p.who })}
                    >
                      Go with this
                    </Button>
                  )}
                </div>
              ))}
            </div>
          ) : change.op === "conflict" ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {change.sides.map((side) => {
                const e = doc.evidence.find((x) => x.id === side.evidenceId);
                return (
                  <div
                    key={side.evidenceId}
                    className="space-y-1.5 rounded-md border border-border px-3 py-2"
                  >
                    <p className="text-2xs font-medium text-muted-foreground">
                      {e ? evidenceFrom(doc, e) : "A source"}
                    </p>
                    <p>{side.says}</p>
                    {pending && (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={decide.isPending}
                        onClick={() => decide.mutate({ decision: "accept", pick: side.evidenceId })}
                      >
                        Go with this
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <Before change={change} />
          )}
          {change.resolution && <p className="text-muted-foreground">{change.resolution}</p>}
          {change.why && (
            <p>
              <span className="text-muted-foreground">Why: </span>
              {change.why}
            </p>
          )}
          {change.evidence.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-2xs text-muted-foreground">Evidence:</span>
              <EvidenceChips doc={doc} ids={change.evidence} />
            </div>
          )}
          {behind.length > 0 && (
            <div className="space-y-1 rounded-md bg-accent/40 px-3 py-2">
              <p className="text-2xs font-medium text-muted-foreground">From the panel's debate</p>
              {behind.slice(0, 5).map((t) => (
                <p key={t.id} className="text-2xs">
                  <span className="font-medium">{DEBATER_LABEL[t.who]}:</span> {t.line}
                </p>
              ))}
              <Button
                size="xs"
                variant="ghost"
                className="-ml-2"
                onClick={() => onShowDebate(change)}
              >
                <MessagesSquare /> See the whole debate
              </Button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** A change that needs a side picked, not a plain accept. */
const sided = (c: StudioChange) => c.op === "conflict" || c.op === "dispute";

export function ChangesReview({
  projectId,
  view,
  onShowDebate,
}: {
  projectId: string;
  view: StudioView;
  onShowDebate: (change: StudioChange) => void;
}) {
  const pending = pendingChanges(view.doc);
  const decided = view.doc.changes.filter((c) => c.status !== "pending");
  const decideAll = useStudioAction(
    projectId,
    (c, id, decision: "accept" | "reject") =>
      c.studio.decideChanges(id, {
        // Conflicts and disputes wait for a side to be picked; Accept all leaves them.
        ids: pending.filter((x) => decision === "reject" || !sided(x)).map((x) => x.id),
        decision,
        pick: null,
      }),
    { success: "Done" },
  );
  const runs = [...new Set(pending.map((c) => c.runId))]
    .map((id) => view.doc.scans.find((s) => s.id === id))
    .filter((s) => s !== undefined);
  const [showDecided, setShowDecided] = useState(false);
  return (
    <div data-testid="studio-changes">
      {pending.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-2">
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
            {pending.length} {pending.length === 1 ? "change" : "changes"} to review. Nothing on the
            map changes until you accept.
            {runs.map((r) => (
              <span key={r.id}>
                {" "}
                From the synthesis of {time(r.startedAt)}: {usageText(r.usage)}.
              </span>
            ))}
          </p>
          <Button
            size="xs"
            variant="ghost"
            disabled={decideAll.isPending}
            onClick={() => decideAll.mutate("reject")}
          >
            Reject all
          </Button>
          <Button
            size="xs"
            disabled={decideAll.isPending || pending.every(sided)}
            onClick={() => decideAll.mutate("accept")}
          >
            <Check /> Accept all
          </Button>
        </div>
      ) : (
        <p className="border-b border-border px-5 py-4 text-xs text-muted-foreground">
          Nothing to review. When a synthesis finds something new in the evidence, each change waits
          here for your accept or reject.
        </p>
      )}
      <ul>
        {pending.map((c) => (
          <ChangeRow
            key={c.id}
            projectId={projectId}
            view={view}
            change={c}
            onShowDebate={onShowDebate}
          />
        ))}
      </ul>
      {decided.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setShowDecided(!showDecided)}
            className="flex w-full items-center gap-1.5 px-5 py-2 text-2xs text-muted-foreground hover:text-foreground"
          >
            <ChevronRight
              className={cn("size-3 transition-transform", showDecided && "rotate-90")}
            />
            Decided ({decided.length})
          </button>
          {showDecided && (
            <ul>
              {decided.slice(0, 100).map((c) => (
                <ChangeRow
                  key={c.id}
                  projectId={projectId}
                  view={view}
                  change={c}
                  onShowDebate={onShowDebate}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
