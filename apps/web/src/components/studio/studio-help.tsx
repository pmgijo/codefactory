import { CircleHelp } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { HELP_STEPS, HELP_TERMS, type HelpStep } from "./studio-help-content";
import type { StudioPageKey } from "./studio-nav";
import { type PhaseKey, phaseOf } from "./studio-steps";

/**
 * Help, on every Product Studio page: a side panel with the whole flow from Discovery to Backlog
 * as a row of steps, what starts each, what the agents do and what is yours, and the terms.
 * It opens on the step of the page you are on.
 */
export function StudioHelp({ page }: { page: StudioPageKey }) {
  const here = phaseOf(page) ?? "understand";
  const [open, setOpen] = useState<PhaseKey>(here);
  return (
    <Sheet onOpenChange={(o) => o && setOpen(here)}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 shrink-0 gap-1 px-2 text-xs text-muted-foreground"
          data-testid="studio-help"
        >
          <CircleHelp className="size-3.5" /> Help
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>How Product Studio works</SheetTitle>
          <SheetDescription>
            From reading the apps to a backlog. Agents do the reading and proposing; you decide.
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4 pb-6">
          <Flow open={open} onPick={setOpen} />
          {HELP_STEPS.map((s) => (
            <Step key={s.key} step={s} open={open === s.key} onToggle={() => setOpen(s.key)} />
          ))}
          <Terms />
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** The five steps as a row of boxes with arrows; each opens its part below. */
function Flow({ open, onPick }: { open: PhaseKey; onPick: (k: PhaseKey) => void }) {
  return (
    <ol className="flex flex-wrap items-center gap-1 text-2xs" aria-label="The flow">
      {HELP_STEPS.map((s, i) => (
        <li key={s.key} className="flex items-center gap-1">
          {i > 0 && (
            <span aria-hidden="true" className="text-muted-foreground">
              →
            </span>
          )}
          <button
            type="button"
            onClick={() => onPick(s.key)}
            aria-current={open === s.key ? "step" : undefined}
            className={cn(
              "rounded-md border border-border px-2 py-1 font-medium",
              open === s.key ? "bg-primary/15 text-foreground" : "text-muted-foreground",
            )}
          >
            {i + 1}. {s.title}
          </button>
        </li>
      ))}
    </ol>
  );
}

function Step({ step, open, onToggle }: { step: HelpStep; open: boolean; onToggle: () => void }) {
  return (
    <section
      className="rounded-lg border border-border text-xs"
      data-testid={`studio-help-${step.key}`}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left"
      >
        <span className="text-sm font-semibold">{step.title}</span>
        <span className="text-muted-foreground">{step.gist}</span>
      </button>
      {open && (
        <div className="flex flex-col gap-2 border-t border-border px-3 py-2">
          <Part label="What starts it" items={[step.starts]} />
          <Part label="What the agents do" items={step.agents} />
          <Part label="What's yours" items={step.you} />
        </div>
      )}
    </section>
  );
}

function Part({ label, items }: { label: string; items: string[] }) {
  return (
    <div>
      <h4 className="font-medium">{label}</h4>
      <ul className="ml-4 list-disc space-y-0.5 text-muted-foreground">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}

function Terms() {
  return (
    <section className="text-xs" data-testid="studio-help-terms">
      <h3 className="mb-1 text-sm font-semibold">The words, in plain terms</h3>
      <dl className="space-y-1">
        {HELP_TERMS.map((t) => (
          <div key={t.term}>
            <dt className="inline font-medium">{t.term}: </dt>
            <dd className="inline text-muted-foreground">{t.means}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
