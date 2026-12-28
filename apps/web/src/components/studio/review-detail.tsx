import { STUDIO_CODE_SOURCE, type StudioChange, type StudioView } from "@codefactory/contracts";
import {
  ChevronRight,
  Code2,
  FileText,
  MessageSquareText,
  MessagesSquare,
  Pencil,
  Sparkles,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Before, Side, Sides } from "./change-parts";
import { DecideButton, DecidedPill } from "./decide-buttons";
import { AskForm, EditForm, editable, ReworkNote } from "./review-actions";
import { verbAll } from "./review-list";
import {
  KIND_LABEL,
  kindOf,
  openConcern,
  pathOf,
  plainTitle,
  sided,
  type Verdict,
  verdictSummary,
  verdictsOf,
} from "./review-model";
import { BundleCard, filesOf, PLAIN_OPS, PlainBody } from "./review-plain";
import { changesOf, type ReviewItem } from "./review-tiers";
import { isFact, suggestionOf } from "./review-words";
import { StudioSidePanel } from "./side-panel";
import { DEBATER_LABEL, evidenceFrom } from "./synth-bits";

/**
 * The selected line, in the pane beside the Review list. A change shows what it is, what it does
 * to the backlog, Now beside Becomes and why; the specialists and findings behind it wait under
 * "Show reasoning". A bundle lists the edits it holds, each with what it becomes.
 */
export type DetailMode = "view" | "edit" | "ask";

export function ReviewDetail({
  projectId,
  view,
  item,
  busy,
  mode,
  onMode,
  onDecide,
  onShowDebate,
}: {
  projectId: string;
  view: StudioView;
  item: ReviewItem;
  busy: boolean;
  mode: DetailMode;
  onMode: (mode: DetailMode) => void;
  onDecide: (decision: "accept" | "reject", pick?: string) => void;
  onShowDebate: (change: StudioChange) => void;
}) {
  const changes = changesOf(item);
  const first = changes[0] as StudioChange;
  const waiting = changes.filter((c) => c.status === "pending");
  const suggestion =
    item.type === "bundle"
      ? sided(first)
        ? null
        : { line: bundleLine(view, item.changes), action: bundleAction(view, item.changes) }
      : suggestionOf(view.doc, first);
  return (
    <StudioSidePanel label="Change" testId="studio-review-detail">
      <div className="flex shrink-0 items-start gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0 flex-1 space-y-1">
          <Crumbs view={view} item={item} />
          <h3 className="text-sm font-medium leading-snug">
            {item.type === "bundle" ? item.label : plainTitle(view.doc, first)}
          </h3>
          {suggestion && (
            <p className="flex items-start gap-1.5 pt-0.5 text-2xs text-muted-foreground">
              <Sparkles className="mt-px size-3 shrink-0" />
              <span>
                Suggested: {suggestion.line.charAt(0).toLowerCase() + suggestion.line.slice(1)}.
              </span>
            </p>
          )}
        </div>
        {waiting.length > 0 ? (
          !sided(first) && (
            <div className="flex shrink-0 gap-1.5">
              <DecideButton
                kind="reject"
                wide={item.type === "bundle"}
                disabled={busy}
                onClick={() => onDecide("reject")}
              >
                {item.type === "bundle" ? "Reject all" : undefined}
              </DecideButton>
              <DecideButton
                kind="accept"
                wide={item.type === "bundle" || !!suggestion}
                disabled={busy || first.rework?.status === "running"}
                className="w-auto border-status-done/50 bg-status-done/10 px-2.5 text-status-done"
                onClick={() => onDecide("accept")}
              >
                {suggestion?.action ?? (item.type === "bundle" ? "Accept all" : undefined)}
              </DecideButton>
            </div>
          )
        ) : (
          <DecidedPill status={first.status === "accepted" ? "accepted" : "rejected"} />
        )}
      </div>
      {item.type === "change" && editable(first) && mode === "view" && (
        <div className="flex shrink-0 gap-1 border-b border-border px-3 py-1">
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => onMode("edit")}
          >
            <Pencil /> Edit
          </Button>
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => onMode("ask")}
          >
            <MessageSquareText /> Ask for changes
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 text-xs scroll-thin">
        {item.type === "bundle" ? (
          <ul className="space-y-2">
            {changes.map((c) => (
              <li key={c.id}>
                {PLAIN_OPS.includes(c.op) ? (
                  <BundleCard view={view} change={c} />
                ) : (
                  <div className="space-y-1.5 rounded-md border border-border px-3 py-2.5">
                    <p className="font-medium">{plainTitle(view.doc, c)}</p>
                    <Before change={c} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : mode === "edit" && editable(first) ? (
          <EditForm
            projectId={projectId}
            view={view}
            change={first}
            onDone={() => onMode("view")}
          />
        ) : mode === "ask" && editable(first) ? (
          <AskForm projectId={projectId} change={first} onDone={() => onMode("view")} />
        ) : (
          <>
            <ReworkNote projectId={projectId} change={first} />
            <ChangeBody
              view={view}
              change={first}
              busy={busy}
              onDecide={onDecide}
              onShowDebate={onShowDebate}
            />
          </>
        )}
      </div>
    </StudioSidePanel>
  );
}

function Crumbs({ view, item }: { view: StudioView; item: ReviewItem }) {
  const first = changesOf(item)[0] as StudioChange;
  const path = pathOf(view.doc, first);
  const kind = kindOf(first);
  return (
    <p className="flex min-w-0 items-center gap-1 text-2xs text-muted-foreground">
      <span className="sr-only">{KIND_LABEL[kind]}</span>
      {(item.type === "bundle" ? item.feature : path.feature) && (
        <span className="truncate">{item.type === "bundle" ? item.feature : path.feature}</span>
      )}
      {item.type === "change" && path.capability && first.op !== "add-capability" && (
        <>
          <ChevronRight className="size-3 shrink-0" />
          <span className="truncate">{path.capability}</span>
        </>
      )}
    </p>
  );
}

function ChangeBody({
  view,
  change,
  busy,
  onDecide,
  onShowDebate,
}: {
  view: StudioView;
  change: StudioChange;
  busy: boolean;
  onDecide: (decision: "accept" | "reject", pick?: string) => void;
  onShowDebate: (change: StudioChange) => void;
}) {
  const { doc } = view;
  const [reasoning, setReasoning] = useState(false);
  const pending = change.status === "pending";
  const verdicts = verdictsOf(doc, change);
  const findings = change.evidence.flatMap((id) => doc.evidence.filter((e) => e.id === id));
  const pick = (side: string) => !busy && onDecide("accept", side);
  const concern = sided(change) ? null : openConcern(doc, change);
  const plain = PLAIN_OPS.includes(change.op);
  const files = plain ? filesOf(view, change) : [];
  return (
    <>
      {concern && (
        <p className="leading-relaxed">
          <span className="font-medium">{DEBATER_LABEL[concern.who]} still has a concern:</span>{" "}
          {concern.line}
        </p>
      )}
      {change.op === "dispute" ? (
        <Section title="Choose one">
          <Sides
            sides={change.positions.map((p) => ({
              key: p.who,
              label: DEBATER_LABEL[p.who],
              body: <Side says={p.says} onPick={pending ? () => pick(p.who) : null} />,
            }))}
          />
        </Section>
      ) : change.op === "conflict" ? (
        <Section title="Choose one">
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
        </Section>
      ) : plain ? (
        <PlainBody view={view} change={change} />
      ) : (
        <Before change={change} />
      )}
      {change.resolution && <p className="text-muted-foreground">{change.resolution}</p>}
      {change.why &&
        !plain &&
        (sided(change) ? (
          <p className="text-muted-foreground">{change.why}</p>
        ) : (
          <Section title="Why">
            <p>{change.why}</p>
          </Section>
        ))}
      {(verdicts.length > 0 || findings.length > 0 || change.original || files.length > 0) && (
        <button
          type="button"
          aria-expanded={reasoning}
          onClick={() => setReasoning(!reasoning)}
          className="flex items-center gap-1.5 text-2xs text-muted-foreground hover:text-foreground"
        >
          <ChevronRight className={cn("size-3 transition-transform", reasoning && "rotate-90")} />
          How this was decided
        </button>
      )}
      {reasoning && change.original && (
        <Section title="What the panel proposed">
          <p className="whitespace-pre-wrap text-muted-foreground">
            {change.original.after ?? change.original.title}
          </p>
        </Section>
      )}
      {reasoning && files.length > 0 && (
        <Section title="Code it found" aside={String(files.length)}>
          <ul className="space-y-0.5 font-mono text-2xs text-muted-foreground">
            {files.map((f) => (
              <li key={f} className="truncate">
                {f}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {reasoning && verdicts.length > 0 && (
        <Section title="Specialists" aside={verdictSummary(verdicts)}>
          <ul className="space-y-1">
            {verdicts.map((v) => (
              <VerdictRow key={v.who} v={v} />
            ))}
          </ul>
          <Button
            size="xs"
            variant="ghost"
            className="-ml-1.5 text-muted-foreground"
            onClick={() => onShowDebate(change)}
          >
            <MessagesSquare /> See the whole debate
          </Button>
        </Section>
      )}
      {reasoning && findings.length > 0 && (
        <Section title="Findings" aside={String(findings.length)}>
          <ul className="space-y-2">
            {findings.slice(0, 12).map((e) => (
              <li key={e.id} className="flex gap-2">
                {e.sourceId === STUDIO_CODE_SOURCE ? (
                  <Code2 className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <FileText className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                )}
                <div className="min-w-0 space-y-0.5">
                  <p className="truncate text-2xs text-muted-foreground">{evidenceFrom(doc, e)}</p>
                  <p className="leading-relaxed">{e.claim}</p>
                </div>
              </li>
            ))}
          </ul>
          {findings.length > 12 && (
            <p className="text-2xs text-muted-foreground">
              and {findings.length - 12} more on the Sources page
            </p>
          )}
        </Section>
      )}
    </>
  );
}

function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h4 className="flex items-center gap-2 text-2xs font-medium tracking-wide text-muted-foreground uppercase">
        {title}
        {aside && <span className="font-normal normal-case tracking-normal">{aside}</span>}
      </h4>
      {children}
    </section>
  );
}

/** One line per specialist: where they stand, and their point in full when opened. */
function VerdictRow({ v }: { v: Verdict }) {
  const [open, setOpen] = useState(false);
  const stance =
    v.verdict === "agree"
      ? v.revised
        ? "Agrees after the revision"
        : "Agrees"
      : v.verdict === "object"
        ? "Objects"
        : "Still has concerns";
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        disabled={!v.line}
        className="flex w-full min-w-0 items-baseline gap-2 text-left"
      >
        <span
          className={cn(
            "size-1.5 shrink-0 translate-y-[-1px] rounded-full",
            v.verdict === "agree"
              ? "bg-status-done"
              : v.verdict === "object"
                ? "bg-status-failed"
                : "bg-status-waiting",
          )}
        />
        <span className="shrink-0 font-medium">{DEBATER_LABEL[v.who]}</span>
        <span className={cn("min-w-0 text-muted-foreground", !open && "truncate")}>
          {stance}
          {v.line &&
            (v.revised ? `. Addressed: ${v.line}` : v.verdict !== "agree" ? `: ${v.line}` : "")}
        </span>
      </button>
    </li>
  );
}

/** What accepting a bundle does, in the suggestion's words. */
function bundleLine(view: StudioView, changes: StudioChange[]): string {
  if (changes.every((c) => isFact(view.doc, c)))
    return "Keep them on the map, since your code already does each one";
  return "Take them together, since each only changes wording or a status the code confirms";
}

function bundleAction(view: StudioView, changes: StudioChange[]): string {
  return verbAll(view, changes);
}
