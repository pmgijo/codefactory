import { STUDIO_CODE_SOURCE, type StudioChange, type StudioView } from "@codefactory/contracts";
import { ChevronRight, Code2, FileText, MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Before, Side, Sides } from "./change-parts";
import { DecideButton, DecidedPill } from "./decide-buttons";
import { KindIcon } from "./review-list";
import {
  impactLine,
  KIND_LABEL,
  kindOf,
  pathOf,
  plainTitle,
  sided,
  type Verdict,
  verdictSummary,
  verdictsOf,
} from "./review-model";
import { StudioSidePanel } from "./side-panel";
import { DEBATER_LABEL, evidenceFrom } from "./synth-bits";

/**
 * The selected change, in the pane beside the Review list: what it is and where it lands, what
 * accepting does to the backlog, Now beside Becomes, why, how each specialist voted and the
 * findings behind it, with Accept and Reject at the top.
 */
export function ReviewDetail({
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
  const kind = kindOf(change);
  const path = pathOf(doc, change);
  const pending = change.status === "pending";
  const verdicts = verdictsOf(doc, change);
  const findings = change.evidence.flatMap((id) => doc.evidence.filter((e) => e.id === id));
  const pick = (side: string) => !busy && onDecide("accept", side);
  return (
    <StudioSidePanel label="Change" testId="studio-review-detail">
      <div className="flex shrink-0 items-start gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="flex min-w-0 items-center gap-1 text-2xs text-muted-foreground">
            <KindIcon kind={kind} />
            <span className="shrink-0">{KIND_LABEL[kind]}</span>
            {path.feature && (
              <>
                <span className="px-0.5">·</span>
                <span className="truncate">{path.feature}</span>
              </>
            )}
            {path.capability && change.op !== "add-capability" && (
              <>
                <ChevronRight className="size-3 shrink-0" />
                <span className="truncate">{path.capability}</span>
              </>
            )}
          </p>
          <h3 className="text-sm font-medium leading-snug">{plainTitle(doc, change)}</h3>
          <p className="text-2xs text-muted-foreground">{impactLine(change)}</p>
        </div>
        {pending ? (
          !sided(change) && (
            <div className="flex shrink-0 gap-1.5">
              <DecideButton kind="reject" disabled={busy} onClick={() => onDecide("reject")} />
              <DecideButton kind="accept" disabled={busy} onClick={() => onDecide("accept")} />
            </div>
          )
        ) : (
          <DecidedPill status={change.status === "accepted" ? "accepted" : "rejected"} />
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 text-xs scroll-thin">
        {change.op === "dispute" ? (
          <Section title="Pick the position to go with">
            <Sides
              sides={change.positions.map((p) => ({
                key: p.who,
                label: DEBATER_LABEL[p.who],
                body: <Side says={p.says} onPick={pending ? () => pick(p.who) : null} />,
              }))}
            />
          </Section>
        ) : change.op === "conflict" ? (
          <Section title="Pick the source to go with">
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
        ) : (
          <Before change={change} />
        )}
        {change.resolution && <p className="text-muted-foreground">{change.resolution}</p>}
        {change.why && (
          <Section title="Why">
            <p>{change.why}</p>
          </Section>
        )}
        {verdicts.length > 0 && (
          <Section
            title={`Specialists on ${path.capability || "this capability"}`}
            aside={verdictSummary(verdicts)}
          >
            <ul className="space-y-1.5">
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
        {findings.length > 0 && (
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
                    <p className="truncate text-2xs text-muted-foreground">
                      {evidenceFrom(doc, e)}
                    </p>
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
      </div>
    </StudioSidePanel>
  );
}

function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: string;
  children: React.ReactNode;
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

const VERDICT = {
  agree: { label: "Agrees", tone: "border-status-done/40 bg-status-done/10 text-status-done" },
  concern: {
    label: "Has concerns",
    tone: "border-status-waiting/40 bg-status-waiting/10 text-status-waiting",
  },
  object: {
    label: "Objects",
    tone: "border-status-failed/40 bg-status-failed/10 text-status-failed",
  },
} as const;

function VerdictRow({ v }: { v: Verdict }) {
  return (
    <li className="flex items-start gap-2">
      <span
        className={cn(
          "mt-px inline-flex h-4.5 w-20 shrink-0 items-center justify-center rounded-full border text-3xs",
          VERDICT[v.verdict].tone,
        )}
      >
        {VERDICT[v.verdict].label}
      </span>
      <p className="min-w-0 leading-relaxed">
        <span className="font-medium">{DEBATER_LABEL[v.who]}</span>
        {v.revised && <span className="text-muted-foreground"> once the draft was revised.</span>}
        {v.line && (
          <span className="block text-muted-foreground">
            {v.revised ? "Raised: " : ""}
            {v.line}
          </span>
        )}
      </p>
    </li>
  );
}
