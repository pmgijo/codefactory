import type { StudioBuiltAnswer, StudioCapability, StudioView } from "@codefactory/contracts";
import { Check, ChevronRight, CircleAlert, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";

/**
 * "Is this really built?" on Decisions. A capability the code calls built gets no work, so a wrong
 * "built" hides a missing feature. Each one is checked against what the vision asks of it; this
 * card shows a few at a time with the target, the check and the code behind it, for a yes or a
 * no, and lets the person trust the rest. Once every one has an answer, it folds to one line.
 */

const SHOWN = 5;

/** Built capabilities, and those the check turned down, still without the person's word. */
function toConfirm(view: StudioView): StudioCapability[] {
  return view.doc.domains
    .flatMap((d) => d.capabilities)
    .filter(
      (c) =>
        c.confirmed === null &&
        (c.state === "built" || (c.state === "partial" && c.builtCheck?.verdict === "short")),
    )
    .sort((a, b) => rank(a) - rank(b));
}

// Those the check found short first, then those it couldn't settle, those it checked, and the rest.
const RANK = { short: 0, unsure: 1, meets: 2 } as const;
const rank = (c: StudioCapability) => (c.builtCheck ? RANK[c.builtCheck.verdict] : 3);

const checkLine = (check: StudioCapability["builtCheck"]) => {
  if (!check) return "Not checked against the vision yet.";
  if (check.verdict === "short")
    return `Falls short: ${check.why || "part of it isn't in the code"}`;
  if (check.verdict === "unsure")
    return `Couldn't be settled from the code: ${check.why || "please check it yourself"}`;
  return "The code does what the vision asks.";
};

export function BuiltCheck({ projectId, view }: { projectId: string; view: StudioView }) {
  const [open, setOpen] = useState(false);
  const confirm = useStudioAction(
    projectId,
    (c, id, req: { ids: string[]; answer: StudioBuiltAnswer }) =>
      c.studio.confirmBuilt(id, { capabilityIds: req.ids, answer: req.answer }),
  );
  const caps = view.doc.domains.flatMap((d) => d.capabilities);
  // One that gap analysis later found unfinished is ordinary work, whatever this check had said.
  const fromCode = caps.filter(
    (c) => c.state === "built" || c.confirmed !== null || c.builtCheck?.verdict === "short",
  );
  if (fromCode.length === 0) return null;
  const todo = toConfirm(view);
  const answered = fromCode.length - todo.length;
  const short = fromCode.filter((c) => c.state === "partial").length;
  const where = new Map(view.doc.evidence.map((e) => [e.id, e.location]));
  const answer = (ids: string[], a: StudioBuiltAnswer) => confirm.mutate({ ids, answer: a });

  const fallShort = todo.filter((c) => c.builtCheck?.verdict === "short").length;
  // Folded, it is one line on top of Decisions: what there is to check, and the way in.
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-2 border-b border-border px-5 py-2 text-left text-xs hover:bg-accent/40"
        data-testid="built-check-line"
      >
        {todo.length === 0 ? (
          <Check className="size-3.5 shrink-0 text-status-done" />
        ) : (
          <CircleAlert
            className={cn(
              "size-3.5 shrink-0",
              fallShort > 0 ? "text-status-waiting" : "text-muted-foreground",
            )}
          />
        )}
        <span className="min-w-0 flex-1 truncate">
          {todo.length === 0
            ? `All ${fromCode.length} capabilities marked built from the code have your answer${short > 0 ? `; ${short} aren't fully built yet` : ""}.`
            : `${todo.length} ${todo.length === 1 ? "capability is" : "capabilities are"} marked built from the code${fallShort > 0 ? `, ${fallShort} falling short of the vision` : ""}. Is that right?`}
        </span>
        <span className="flex shrink-0 items-center gap-0.5 text-2xs text-muted-foreground">
          {todo.length === 0 ? "Show" : "Check"} <ChevronRight className="size-3.5" />
        </span>
      </button>
    );

  const rows = (todo.length > 0 ? todo : fromCode).slice(0, SHOWN);
  return (
    <section
      className="max-h-[45vh] shrink-0 overflow-y-auto border-b border-border bg-card scroll-thin"
      data-testid="built-check"
    >
      <header className="space-y-0.5 border-b border-border px-5 py-2.5">
        <div className="flex items-center gap-2">
          <h2 className="flex-1 text-xs font-semibold">Is this really built?</h2>
          <Button size="sm" variant="ghost" className="h-6" onClick={() => setOpen(false)}>
            Fold
          </Button>
        </div>
        <p className="text-2xs text-muted-foreground">
          {fromCode.length} {fromCode.length === 1 ? "capability is" : "capabilities are"} marked
          built from the code, and get no work while they are. Each is checked against what the
          vision asks of it; say whether it's right. {answered > 0 && `${answered} answered.`}
        </p>
      </header>
      <ul className="divide-y divide-border/60">
        {rows.map((c) => {
          const at = c.evidence.map((id) => where.get(id)).find(Boolean);
          const isShort = c.builtCheck?.verdict === "short";
          return (
            <li key={c.id} className="flex items-start gap-3 px-5 py-2.5" data-testid="built-row">
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-xs font-medium">{c.name}</p>
                {c.target && (
                  <p className="text-2xs text-muted-foreground">
                    <span className="text-foreground/80">Vision asks:</span> {c.target}
                  </p>
                )}
                <p
                  className={cn(
                    "flex items-center gap-1 text-2xs",
                    isShort ? "text-status-waiting" : "text-muted-foreground",
                  )}
                >
                  {isShort && <CircleAlert className="size-3 shrink-0" />}
                  {checkLine(c.builtCheck)}
                  {at && <span className="truncate font-mono text-3xs opacity-70"> · {at}</span>}
                </p>
              </div>
              {c.confirmed === null ? (
                <div className="flex shrink-0 gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 w-20"
                    disabled={confirm.isPending}
                    onClick={() => answer([c.id], "yes")}
                  >
                    <Check /> Built
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 w-20"
                    disabled={confirm.isPending}
                    onClick={() => answer([c.id], "no")}
                  >
                    <X /> Not yet
                  </Button>
                </div>
              ) : (
                <span className="shrink-0 text-2xs text-muted-foreground">
                  {c.confirmed === "no" ? "Not yet" : c.confirmed === "yes" ? "Built" : "Trusted"}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {todo.length > 0 ? (
        <footer className="flex items-center gap-2 border-t border-border px-5 py-2 text-2xs text-muted-foreground">
          <span className="min-w-0 flex-1">
            "Not yet" puts the missing part in Decisions as work.
            {todo.length > SHOWN && ` ${todo.length - SHOWN} more after these.`}
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="h-7"
            disabled={confirm.isPending}
            onClick={() =>
              answer(
                todo.map((c) => c.id),
                "trusted",
              )
            }
          >
            Trust the check for all {todo.length}
          </Button>
        </footer>
      ) : null}
    </section>
  );
}
