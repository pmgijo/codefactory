import {
  STUDIO_CODE_SOURCE,
  type StudioDebater,
  type StudioDoc,
  type StudioEvidence,
  type StudioUsage,
  type StudioView,
} from "@codefactory/contracts";
import { useNavigate } from "@tanstack/react-router";
import { Layers, Loader2, Sparkles } from "lucide-react";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { money, tokens } from "@/components/usage/format";
import { currentStateDone, useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";

/** Small pieces the evidence, synthesis, debate and review screens share. */

export const DEBATER_LABEL: Record<StudioDebater, string> = {
  lead: "Lead analyst",
  experience: "Customer experience",
  policy: "Policy and risk",
  codebase: "Codebase",
  users: "Users (SOP personas)",
};

/** "12 calls · 84k tokens · $0.14", or "cost not reported" when no provider said. */
export function usageText(u: StudioUsage): string {
  if (u.calls === 0) return "No agent calls yet";
  const cost = u.costUsd === null ? "cost not reported" : money(u.costUsd);
  return `${u.calls} ${u.calls === 1 ? "call" : "calls"} · ${tokens(u.inputTokens + u.outputTokens)} tokens · ${cost}`;
}

/** When the newest finished synthesis ended, or null before the first. */
export function lastSynthesis(doc: StudioDoc): string | null {
  return doc.scans.find((s) => s.status === "done" && !s.focus)?.finishedAt ?? null;
}

/** Evidence read since the last synthesis, which the next one weighs for the first time. */
export function newEvidence(doc: StudioDoc): number {
  const since = lastSynthesis(doc);
  return since ? doc.evidence.filter((e) => e.at > since).length : doc.evidence.length;
}

export const pendingChanges = (doc: StudioDoc) => doc.changes.filter((c) => c.status === "pending");

/** Where a piece of evidence came from, such as "Credit policy · 4.2.1". */
export function evidenceFrom(doc: StudioDoc, e: StudioEvidence): string {
  const title =
    e.sourceId === STUDIO_CODE_SOURCE
      ? "Code"
      : (doc.sources.find((s) => s.id === e.sourceId)?.title ?? "Removed source");
  return e.location ? `${title} · ${e.location}` : title;
}

/** Evidence cited by id, as small chips: where it came from, the claim on hover. */
export function EvidenceChips({
  doc,
  ids,
  max = 6,
}: {
  doc: StudioDoc;
  ids: string[];
  max?: number;
}) {
  const byId = new Map(doc.evidence.map((e) => [e.id, e]));
  const found = ids.flatMap((id) => {
    const e = byId.get(id);
    return e ? [e] : [];
  });
  if (found.length === 0) return null;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {found.slice(0, max).map((e) => (
        <span
          key={e.id}
          title={e.claim}
          className="inline-flex h-5 max-w-64 items-center rounded-[4px] border border-border px-1.5 text-2xs text-muted-foreground"
        >
          <span className="truncate">{evidenceFrom(doc, e)}</span>
        </span>
      ))}
      {found.length > max && (
        <span className="text-2xs text-muted-foreground">+{found.length - max} more</span>
      )}
    </span>
  );
}

/**
 * The Synthesize button: starts a synthesis (or, with a focus, one area of it) and opens the
 * Synthesize page to watch the panel. Shows how much new evidence is waiting.
 */
export function SynthesizeButton({
  projectId,
  view,
  focus = "",
  onStarted,
  className,
}: {
  projectId: string;
  view: StudioView;
  focus?: string;
  onStarted?: () => void;
  className?: string;
}) {
  const navigate = useNavigate();
  const running = view.doc.scans.some((s) => s.status === "running");
  const run = useStudioAction(projectId, (c, id, f: string) => c.studio.runScan(id, f));
  const fresh = newEvidence(view.doc);
  const [asking, setAsking] = useState(false);
  // With existing code that isn't mapped yet, the button leads to Current state first.
  if (!currentStateDone(view) && !running) {
    return (
      <Button
        size="sm"
        className={className}
        title="Synthesis builds on a map of what the code already does; make it once first"
        onClick={() =>
          void navigate({
            to: "/projects/$projectId/studio",
            params: { projectId },
            search: { page: "current" },
          })
        }
      >
        <Layers />
        {view.doc.codebase?.status === "indexing"
          ? "Mapping current state…"
          : "Map current state first"}
      </Button>
    );
  }
  const pending = pendingChanges(view.doc).length;
  const start = () =>
    run.mutate(focus.trim(), {
      onSuccess: () => {
        setAsking(false);
        onStarted?.();
        void navigate({
          to: "/projects/$projectId/studio",
          params: { projectId },
          search: { page: "synthesize" },
        });
      },
    });
  return (
    <>
      <Button
        size="sm"
        className={className}
        disabled={running || run.isPending}
        title="The specialist panel weighs all the findings and the code, debates, and proposes changes for you to review"
        onClick={() => (pending > 0 ? setAsking(true) : start())}
      >
        {running ? <Loader2 className="animate-spin" /> : <Sparkles />}
        {running ? "Synthesizing…" : "Synthesize"}
        {!running && fresh > 0 && (
          <span className="rounded-full bg-primary-foreground/20 px-1.5 text-2xs tabular-nums">
            {fresh} new
          </span>
        )}
      </Button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pending} {pending === 1 ? "change is" : "changes are"} still waiting in Review
            </AlertDialogTitle>
            <AlertDialogDescription>
              {focus.trim()
                ? `A synthesis of ${focus.trim()} replaces the waiting changes it proposes again and keeps the rest.`
                : "A new synthesis replaces the waiting changes with a fresh set."}{" "}
              What you already accepted stays on the map and stays locked.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() =>
                void navigate({
                  to: "/projects/$projectId/studio",
                  params: { projectId },
                  search: { page: "review" },
                })
              }
            >
              Review first
            </AlertDialogCancel>
            <AlertDialogAction onClick={start} disabled={run.isPending}>
              Synthesize again
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Break one capability down into epics and stories, with the panel. */
export function BreakDownButton({
  projectId,
  view,
  capabilityId,
  label = "Break down",
  size = "xs",
  className,
}: {
  projectId: string;
  view: StudioView;
  capabilityId: string;
  label?: string;
  size?: "xs" | "sm";
  className?: string;
}) {
  const running = view.doc.scans.find((s) => s.status === "running");
  const name = view.doc.domains
    .flatMap((d) => d.capabilities)
    .find((c) => c.id === capabilityId)?.name;
  // Only the capability being broken down spins; the others wait, saying why.
  const mine = !!running && running.progress?.total === 1 && running.focus === name;
  const run = useStudioAction(projectId, (c, id, cap: string) => c.studio.runScan(id, "", cap), {
    success: "The panel is breaking it down. Its stories will wait in Review.",
  });
  const busy = run.isPending && run.variables === capabilityId;
  return (
    <Button
      size={size}
      variant="outline"
      className={cn("shrink-0", className)}
      disabled={!!running || run.isPending}
      title={
        running && !mine
          ? `Wait: the panel is working on ${running.focus || "a synthesis"}`
          : "The specialist panel drafts epics and stories with acceptance criteria, critiques them and agrees; they wait in Review for your yes"
      }
      onClick={(e) => {
        e.stopPropagation();
        run.mutate(capabilityId);
      }}
    >
      {mine || busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
      {label}
    </Button>
  );
}
