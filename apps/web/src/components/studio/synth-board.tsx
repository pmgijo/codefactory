import type { StudioChange, StudioScan, StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Compass, FolderSearch, Layers } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { liveFindings } from "./evidence-list";
import { StepMark, type StepState } from "./step-mark";
import { pendingChanges } from "./synth-bits";
import { ReadingNow } from "./synth-flow";
import { synthInputs } from "./synth-inputs";

/**
 * The top of the Synthesize page: one card that reads left to right. What goes in, what
 * Synthesize does with it (and where the latest run is), and what comes out. The three columns
 * share one row style. `children` is the card's footer: the latest run and the button.
 */

const INPUT_ICON = { current: Layers, vision: Compass, sources: FolderSearch } as const;

function Column({
  title,
  first,
  children,
}: {
  title: string;
  first?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      className={cn(
        "relative min-w-0 px-4 py-3",
        !first && "border-t border-border lg:border-t-0 lg:border-l",
      )}
    >
      {!first && (
        <span
          aria-hidden="true"
          className="absolute top-2.5 -left-2.5 hidden size-5 items-center justify-center rounded-full border border-border bg-background text-muted-foreground lg:flex"
        >
          <ArrowRight className="size-3" />
        </span>
      )}
      <h3 className="pb-1.5 text-xs font-medium">{title}</h3>
      {children}
    </section>
  );
}

/** One row of any column: a mark, what it is, a hint under it, and its value on the right. */
function Row({
  mark,
  label,
  hint,
  value,
  tone,
}: {
  mark: ReactNode;
  label: string;
  hint: string;
  value?: ReactNode;
  tone?: string;
}) {
  return (
    <span className="flex items-start gap-2.5 py-1.5">
      <span className="flex h-4 w-4 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-3.5">
        {mark}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs">{label}</span>
        <span className="block text-2xs text-muted-foreground">{hint}</span>
      </span>
      {value && (
        <span className={cn("shrink-0 text-xs font-medium tabular-nums", tone)}>{value}</span>
      )}
    </span>
  );
}

/** What the changes waiting for review are, by kind, in the order they matter. */
const KINDS: { label: string; ops: StudioChange["op"][]; decide?: boolean }[] = [
  { label: "Need your decision", ops: ["conflict", "dispute"], decide: true },
  { label: "New capabilities", ops: ["add-capability"] },
  { label: "New epics", ops: ["add-epic"] },
  { label: "New stories", ops: ["add-story"] },
  { label: "Updates to the map", ops: ["edit-capability", "merge-capabilities", "edit-story"] },
];

function Output({ view }: { view: StudioView }) {
  const pending = pendingChanges(view.doc);
  const gaps = view.doc.domains
    .flatMap((d) => d.capabilities)
    .filter((c) => c.state !== "built").length;
  if (pending.length === 0) {
    return (
      <p className="py-1.5 text-xs text-muted-foreground">
        {view.doc.domains.length > 0
          ? `Nothing waits for review. The backlog has ${gaps} ${gaps === 1 ? "gap" : "gaps"} to build.`
          : "New capabilities, epics and stories that close the gaps, each with its evidence. You review them before they reach the backlog."}
      </p>
    );
  }
  return (
    <dl className="text-xs">
      {KINDS.map((k) => {
        const n = pending.filter((c) => k.ops.includes(c.op)).length;
        return n === 0 ? null : (
          <div key={k.label} className="flex items-center justify-between py-1">
            <dt>{k.label}</dt>
            <dd className={cn("font-medium tabular-nums", k.decide && "text-status-waiting")}>
              {n}
            </dd>
          </div>
        );
      })}
      <div className="mt-1 flex items-center justify-between border-t border-border pt-2 text-muted-foreground">
        <dt>Waiting for review</dt>
        <dd className="tabular-nums">{pending.length}</dd>
      </div>
    </dl>
  );
}

export function SynthBoard({
  projectId,
  view,
  run,
  onEvidence,
  children,
}: {
  projectId: string;
  view: StudioView;
  run: StudioScan | undefined;
  onEvidence: () => void;
  children: ReactNode;
}) {
  const claims = liveFindings(view).length;
  const running = run?.status === "running";
  const failed = run?.status === "failed";
  const mapTurns = run?.debate.filter((t) => !t.capabilityId) ?? [];
  const mapDone = mapTurns.some((t) => t.step === "agree" && t.status === "done");
  const reading = running && mapTurns.length === 0;
  const p = run?.progress;
  const mapState: StepState =
    !run || reading ? "todo" : mapDone ? "done" : failed ? "failed" : running ? "now" : "done";
  const breakState: StepState =
    !run || (running && !mapDone) || (failed && !mapDone)
      ? "todo"
      : running
        ? "now"
        : failed
          ? "failed"
          : "done";
  return (
    <div className="rounded-lg border border-border" data-testid="studio-synth-board">
      <div className="grid lg:grid-cols-3">
        <Column title="What goes in" first>
          {synthInputs(view).map((i) => {
            const Icon = INPUT_ICON[i.page];
            return (
              <Link
                key={i.page}
                to="/projects/$projectId/studio"
                params={{ projectId }}
                search={{ page: i.page }}
                className="-mx-2 block rounded-md px-2 hover:bg-accent/50"
              >
                <Row
                  mark={<Icon />}
                  label={i.label}
                  hint={i.gives}
                  value={i.value}
                  tone={i.ready ? undefined : "text-status-waiting"}
                />
              </Link>
            );
          })}
        </Column>
        <Column title="What Synthesize does">
          <ol aria-label="How synthesis works" data-testid="studio-flow">
            <li>
              <button
                type="button"
                onClick={onEvidence}
                disabled={claims === 0}
                title={claims > 0 ? "See the findings" : undefined}
                className="-mx-2 block w-[calc(100%+1rem)] rounded-md px-2 text-left enabled:hover:bg-accent/50"
              >
                <Row
                  mark={<StepMark n={1} state={reading ? "now" : run ? "done" : "todo"} />}
                  label="Gathers the findings"
                  hint="Sources and code, as short findings"
                  value={claims > 0 ? `${claims} findings` : undefined}
                />
              </button>
              {reading && <ReadingNow view={view} run={run} />}
            </li>
            <li>
              <Row
                mark={<StepMark n={2} state={mapState} />}
                label="Debates what's missing"
                hint="Four specialists challenge a first draft"
                value={mapState === "done" ? "Agreed" : undefined}
              />
            </li>
            <li>
              <Row
                mark={<StepMark n={3} state={breakState} />}
                label="Breaks down each gap"
                hint="Into epics and stories you can build"
                value={p && p.total > 0 ? `${p.done} of ${p.total}` : undefined}
              />
            </li>
          </ol>
        </Column>
        <Column title="What comes out">
          <Output view={view} />
        </Column>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-4 py-2.5">
        {children}
      </div>
    </div>
  );
}
