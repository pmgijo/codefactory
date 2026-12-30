import type { StudioChange, StudioScan, StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight, ChevronRight, Compass, FolderSearch, History, Layers } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { pendingChanges } from "./synth-bits";
import { synthInputs } from "./synth-inputs";
import { Row, SynthSteps } from "./synth-steps";

/**
 * The top of the Gap analysis page: one card that reads left to right. What goes in, what
 * the comparison does with it (and where the latest run is), and what comes out. The three columns
 * share one row style. `children` is the card's footer: the latest run and the button.
 */

const INPUT_ICON = { new: Layers, old: History, vision: Compass, sources: FolderSearch } as const;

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
        "relative min-w-0 px-5 py-4",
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
      <h3 className="pb-3 text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

/** What the changes waiting for review are, by kind, in the order they matter. */
const KINDS: { label: string; ops: StudioChange["op"][]; decide?: boolean }[] = [
  { label: "Gaps to close", ops: ["add-capability", "add-epic", "add-story"] },
  { label: "Questions for you", ops: ["conflict", "dispute"], decide: true },
  { label: "Corrections", ops: ["edit-capability", "merge-capabilities", "edit-story"] },
];

function Output({ view }: { view: StudioView }) {
  const pending = pendingChanges(view.doc);
  const gaps = view.doc.domains
    .flatMap((d) => d.capabilities)
    .filter((c) => c.state !== "built").length;
  // Before and during a first run the column says what will come, not that there is nothing.
  const finished = view.doc.scans.some((s) => s.status === "done");
  const running = view.doc.scans.some((s) => s.status === "running");
  if (pending.length === 0) {
    return (
      <p className="py-1.5 text-xs text-muted-foreground">
        {finished && !running
          ? `Nothing waits for you. ${gaps} ${gaps === 1 ? "capability isn't" : "capabilities aren't"} fully built.`
          : "The gaps worth closing, most valuable first, each with why it matters and the proof. Nothing becomes work until you accept it."}
      </p>
    );
  }
  return (
    <div className="text-xs">
      {KINDS.map((k) => {
        const n = pending.filter((c) => k.ops.includes(c.op)).length;
        return n === 0 ? null : (
          <Link
            key={k.label}
            to="/projects/$projectId/studio"
            params={{ projectId: view.doc.projectId }}
            search={{ page: "review" }}
            title="Open the list in Decisions"
            className="-mx-2 flex items-center rounded-md px-2 py-1 hover:bg-accent focus-visible:bg-accent"
          >
            <span className="flex-1">{k.label}</span>
            <span className={cn("font-medium tabular-nums", k.decide && "text-status-waiting")}>
              {n}
            </span>
            <ChevronRight className="ml-1 size-3 text-muted-foreground" />
          </Link>
        );
      })}
      <p className="pt-2 text-2xs leading-relaxed text-muted-foreground">
        Listed in Decisions, most valuable first. Nothing becomes work until you accept it.
      </p>
    </div>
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
  return (
    <div className="rounded-lg border border-border" data-testid="studio-synth-board">
      <div className="grid lg:grid-cols-[1fr_1.4fr_1fr]">
        <Column title="What goes in" first>
          {synthInputs(view).map((i) => {
            const Icon = INPUT_ICON[i.key];
            return (
              <Link
                key={i.key}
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
                  detail={i.detail}
                  tone={
                    i.ready
                      ? undefined
                      : i.page === "sources"
                        ? "font-normal text-muted-foreground"
                        : "text-status-waiting"
                  }
                />
              </Link>
            );
          })}
        </Column>
        <Column title="What happens">
          <SynthSteps view={view} run={run} onEvidence={onEvidence} />
        </Column>
        <Column title="What comes out">
          <Output view={view} />
        </Column>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border bg-muted/30 px-5 py-3">
        {children}
      </div>
    </div>
  );
}
