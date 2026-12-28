import type { StudioChange, StudioView } from "@codefactory/contracts";
import { ChevronRight, MessagesSquare } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { DecideActions, DecideButton, DecidedPill } from "./decide-buttons";
import { ChangeGroups } from "./review-groups";
import { time } from "./source-rows";
import {
  DEBATER_LABEL,
  EvidenceChips,
  evidenceFrom,
  pendingChanges,
  usageText,
} from "./synth-bits";

/**
 * The Review page: everything syntheses (and drafted signals) propose to the map, waiting on the
 * person. Each row says what changes; opened, it shows what it was and what it becomes, why the
 * panel proposed it, the evidence behind it and the debate that led there. Accept applies it,
 * Reject drops it; nothing on the map changes otherwise.
 */

const OP_LABEL: Record<StudioChange["op"], string> = {
  "add-capability": "New capability",
  "edit-capability": "Update details",
  "merge-capabilities": "Merge",
  "add-epic": "New epic",
  "add-story": "New story",
  "edit-story": "Reword",
  conflict: "Conflict",
  dispute: "Needs your decision",
};

/**
 * A change's name without the verb its label already says, and what an added epic or story goes
 * under. "Add story Open a session to Replay sessions" reads as "Open a session", in
 * "Replay sessions".
 */
export function changeName(change: StudioChange): { name: string; under: string | null } {
  const added = change.capability?.name ?? change.epic?.title ?? change.story?.title;
  const rest = change.title.replace(
    /^(Add (capability|epic|story)|Update capability|Reword story|Merge) /,
    "",
  );
  if (added && change.op.startsWith("add-") && rest.startsWith(`${added} to `)) {
    const under = rest.slice(added.length + 4);
    return { name: added, under: under === change.domain ? null : under };
  }
  return { name: rest, under: null };
}

/** Two or more texts side by side, each under a small caption, with no boxes. */
function Sides({ sides }: { sides: { key: string; label: string; body: ReactNode }[] }) {
  return (
    <div className={cn("grid gap-x-6 gap-y-3", sides.length > 1 && "sm:grid-cols-2")}>
      {sides.map((s) => (
        <div key={s.key} className="min-w-0 space-y-1">
          <p className="text-2xs text-muted-foreground">{s.label}</p>
          {s.body}
        </div>
      ))}
    </div>
  );
}

/**
 * A text with the words the other side doesn't have marked: struck through on the old side,
 * highlighted on the new, so what accepting changes stands out.
 */
function Marked({ text, other, old }: { text: string; other: string | null; old: boolean }) {
  const theirs = new Set((other ?? "").toLowerCase().split(/\s+/));
  // Each word keyed by where it starts in the text, since words repeat.
  let offset = 0;
  return (
    <p className={cn("whitespace-pre-wrap", old && "text-muted-foreground")}>
      {text.split(/(\s+)/).map((w) => {
        const at = offset;
        offset += w.length;
        const changed = other !== null && w.trim() && !theirs.has(w.toLowerCase());
        return changed ? (
          <span
            key={`w${at}`}
            className={
              old
                ? "line-through decoration-status-failed/60"
                : "rounded-[3px] bg-status-done/20 px-0.5 text-foreground"
            }
          >
            {w}
          </span>
        ) : (
          w
        );
      })}
    </p>
  );
}

function Before({ change }: { change: StudioChange }) {
  const sides = [
    ...(change.before
      ? [
          {
            key: "now",
            label: "Now",
            body: <Marked text={change.before} other={change.after} old />,
          },
        ]
      : []),
    ...(change.after
      ? [
          {
            key: "after",
            label: change.before ? "Becomes" : "Adds",
            body: <Marked text={change.after} other={change.before} old={false} />,
          },
        ]
      : []),
  ];
  return sides.length > 0 ? <Sides sides={sides} /> : null;
}

/** What an update changes, in a couple of words: rename, new status, gap or description. */
function opLabel(change: StudioChange): string {
  if (change.op !== "edit-capability" || !change.fields) return OP_LABEL[change.op];
  const keys = Object.keys(change.fields);
  if (keys.length > 1) return "Update details";
  return (
    { name: "Rename", state: "Change status", gap: "Update gap", summary: "Update description" }[
      keys[0] as "name" | "state" | "gap" | "summary"
    ] ?? "Update"
  );
}

/** A change that needs a side picked, not a plain accept. */
export const sided = (c: StudioChange) => c.op === "conflict" || c.op === "dispute";

/** One side of a conflict or dispute, with the button that settles it that way. */
function Side({ says, onPick }: { says: string; onPick: (() => void) | null }) {
  return (
    <>
      <p>{says}</p>
      {onPick && (
        <Button size="xs" variant="outline" onClick={onPick}>
          Go with this
        </Button>
      )}
    </>
  );
}

export function ChangeRow({
  projectId,
  view,
  change,
  onShowDebate,
  grouped = false,
}: {
  projectId: string;
  view: StudioView;
  change: StudioChange;
  onShowDebate: (change: StudioChange) => void;
  /** Under its capability and feature, which already name it, so the row doesn't repeat them. */
  grouped?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { name, under } = changeName(change);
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
  const pick = (side: string) =>
    !decide.isPending && decide.mutate({ decision: "accept", pick: side });
  const doc = view.doc;
  const debate = view.doc.scans.find((s) => s.id === change.runId)?.debate ?? [];
  const behind = debate.filter((t) => change.debate.includes(t.id) && t.step !== "draft");
  return (
    <li className="border-b border-border" data-testid="studio-change">
      <div className="group/row flex min-h-10 items-center gap-2 px-5 py-1.5 text-xs">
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
              "w-28 shrink-0 text-2xs",
              sided(change) ? "text-status-waiting" : "text-muted-foreground",
            )}
          >
            {opLabel(change)}
          </span>
          {grouped && change.op === "edit-capability" ? (
            <span className="min-w-0 truncate text-muted-foreground">{change.why}</span>
          ) : (
            <span className="min-w-0 truncate font-medium">{name}</span>
          )}
          {under && (
            <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
              in {under}
            </span>
          )}
          {change.domain && !grouped && (
            <span className="ml-auto w-44 shrink-0 truncate text-right text-2xs text-muted-foreground">
              {change.domain}
            </span>
          )}
        </button>
        {pending ? (
          sided(change) ? (
            <DecideActions reveal={!open}>
              <Button size="xs" variant="outline" className="w-full" onClick={() => setOpen(true)}>
                Pick a side
              </Button>
            </DecideActions>
          ) : (
            <DecideActions reveal={!open}>
              <DecideButton
                kind="reject"
                wide
                aria-label={`Reject ${change.title}`}
                disabled={decide.isPending}
                onClick={() => decide.mutate({ decision: "reject" })}
              />
              <DecideButton
                kind="accept"
                wide
                aria-label={`Accept ${change.title}`}
                disabled={decide.isPending}
                onClick={() => decide.mutate({ decision: "accept" })}
              />
            </DecideActions>
          )
        ) : (
          <DecideActions>
            <DecidedPill status={change.status === "accepted" ? "accepted" : "rejected"} />
          </DecideActions>
        )}
      </div>
      {open && (
        <div className="space-y-3 pt-1 pr-5 pb-4 pl-10 text-xs">
          {change.op === "dispute" ? (
            <Sides
              sides={change.positions.map((p) => ({
                key: p.who,
                label: DEBATER_LABEL[p.who],
                body: <Side says={p.says} onPick={pending ? () => pick(p.who) : null} />,
              }))}
            />
          ) : change.op === "conflict" ? (
            <Sides
              sides={change.sides.map((side) => {
                const e = doc.evidence.find((x) => x.id === side.evidenceId);
                return {
                  key: side.evidenceId,
                  label: e ? evidenceFrom(doc, e) : "A source",
                  body: (
                    <Side says={side.says} onPick={pending ? () => pick(side.evidenceId) : null} />
                  ),
                };
              })}
            />
          ) : (
            <Before change={change} />
          )}
          {change.resolution && <p className="text-muted-foreground">{change.resolution}</p>}
          {change.why && (
            <div className="space-y-1">
              <p className="text-2xs text-muted-foreground">Why</p>
              <p>{change.why}</p>
            </div>
          )}
          {change.evidence.length > 0 && (
            <div className="space-y-1">
              <p className="text-2xs text-muted-foreground">Findings</p>
              <EvidenceChips doc={doc} ids={change.evidence} />
            </div>
          )}
          {behind.length > 0 && (
            <div className="space-y-1">
              <p className="text-2xs text-muted-foreground">What the specialists said</p>
              {behind.slice(0, 5).map((t) => (
                <p key={t.id}>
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
  // The panel's summary of the whole run, said once here rather than on every change.
  const agreed =
    runs[0]?.debate.find((t) => t.step === "agree" && !t.capabilityId && t.status === "done")
      ?.line ?? "";
  return (
    <div data-testid="studio-changes">
      {pending.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-2">
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              {pending.length} {pending.length === 1 ? "change" : "changes"} waiting
            </span>
            {runs.map((r) => (
              <span key={r.id} className="ml-2 text-2xs" title={usageText(r.usage)}>
                from the synthesis on {time(r.startedAt)}
              </span>
            ))}
          </p>
          <DecideActions>
            <DecideButton
              kind="reject"
              wide
              disabled={decideAll.isPending}
              onClick={() => decideAll.mutate("reject")}
            >
              Reject all
            </DecideButton>
            <DecideButton
              kind="accept"
              wide
              disabled={decideAll.isPending || pending.every(sided)}
              onClick={() => decideAll.mutate("accept")}
            >
              Accept all
            </DecideButton>
          </DecideActions>
        </div>
      ) : (
        <p className="border-b border-border px-5 py-4 text-xs text-muted-foreground">
          Nothing to review. When a synthesis finds something new in the evidence, each change waits
          here for your accept or reject.
        </p>
      )}
      {agreed && (
        <details className="group border-b border-border px-5 py-2 text-xs">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-2xs text-muted-foreground hover:text-foreground">
            <ChevronRight className="size-3 transition-transform group-open:rotate-90" />
            What the panel agreed for this synthesis
          </summary>
          <p className="pt-1.5 pl-4.5 leading-relaxed">{agreed}</p>
        </details>
      )}
      <ChangeGroups
        projectId={projectId}
        view={view}
        changes={pending}
        onShowDebate={onShowDebate}
      />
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
