import type { StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { StudioPageKey } from "./studio-nav";
import { pendingChanges } from "./synth-bits";

/** One of synthesis's three inputs: what it holds now, whether it's ready, and what it gives. */
export interface SynthInput {
  page: StudioPageKey;
  label: string;
  /** What it holds now, in a few words ("62 built", "4 goals"). */
  value: string;
  ready: boolean;
  /** What synthesis takes from it, in one line. */
  gives: string;
}

/** Current state, Vision and Sources, as synthesis reads them. */
export function synthInputs(view: StudioView): SynthInput[] {
  const cb = view.doc.codebase;
  const built = (cb?.asIs ?? []).reduce((n, d) => n + d.capabilities.length, 0);
  const sources = view.doc.sources.filter((s) => s.kind !== "legacy").length;
  const claims = view.doc.evidence.filter((e) => !e.id.startsWith("app:")).length;
  return [
    {
      page: "current",
      label: "Current state",
      value: !view.code.real
        ? "No code yet"
        : cb?.status === "done"
          ? `${built} built`
          : "Not mapped",
      ready: !view.code.real || cb?.status === "done",
      gives:
        "What the code already does. Synthesize counts it as built and won't propose it again.",
    },
    {
      page: "vision",
      label: "Vision",
      value: view.vision.goals.length > 0 ? `${view.vision.goals.length} goals` : "Not set",
      ready: view.vision.goals.length > 0,
      gives: "Where the product is going. Gaps are ranked by the goals they hold back.",
    },
    {
      page: "sources",
      label: "Sources",
      value: sources > 0 ? `${claims} claims from ${sources}` : "None yet",
      ready: sources > 0,
      gives:
        "Evidence from policies, SOPs and meetings that backs a capability or asks for a new one.",
    },
  ];
}

/** The gaps the last synthesis left to build, and the changes still to review. */
export function synthOutput(view: StudioView): string {
  const pending = pendingChanges(view.doc).length;
  const gaps = view.doc.domains
    .flatMap((d) => d.capabilities)
    .filter((c) => c.state !== "built").length;
  if (pending > 0) return `${pending} changes to review`;
  if (view.doc.domains.length > 0) return `${gaps} gaps to build`;
  return "Not run yet";
}

/**
 * What goes into a synthesis and what comes out, before you run it: the three inputs with what
 * each holds and whether it's ready, then the output. One flat row, divided by hairlines.
 */
export function SynthInputs({ projectId, view }: { projectId: string; view: StudioView }) {
  const inputs = synthInputs(view);
  return (
    <div className="border-b border-border px-5 py-3" data-testid="studio-synth-inputs">
      <h3 className="pb-2 text-2xs font-medium tracking-wide text-muted-foreground uppercase">
        What goes in, what comes out
      </h3>
      <div className="flex flex-wrap items-stretch gap-y-3">
        {inputs.map((i) => (
          <Link
            key={i.page}
            to="/projects/$projectId/studio"
            params={{ projectId }}
            search={{ page: i.page }}
            title={i.gives}
            className="group flex min-w-40 flex-1 flex-col gap-0.5 border-r border-border pr-4 pl-4 first:pl-0"
          >
            <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  i.ready ? "bg-status-done" : "bg-status-waiting",
                )}
              />
              {i.label}
            </span>
            <span className="text-sm font-medium group-hover:underline">{i.value}</span>
            <span className="text-2xs text-muted-foreground">{i.gives}</span>
          </Link>
        ))}
        <div className="flex min-w-56 flex-[1.4] items-start gap-3 pl-4">
          <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="flex flex-col gap-0.5">
            <span className="text-2xs text-muted-foreground">Comes out</span>
            <span className="text-sm font-medium">{synthOutput(view)}</span>
            <span className="text-2xs text-muted-foreground">
              Proposed changes for the gaps: new capabilities, epics and stories with acceptance
              criteria, each with its evidence. Nothing changes until you accept.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
