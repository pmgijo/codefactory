import {
  type AutonomyMode,
  type FactoryIntake,
  type FactoryLimits,
  isFactoryMode,
  type Project,
} from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { CheckRemoteButton } from "@/components/github/remote-check";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useClient } from "@/lib/api";
import { factoryKeys, modeErrorText, useFactoryStatus, useVision } from "@/lib/factory";
import { cn } from "@/lib/utils";
import { AutonomyLadder } from "./autonomy-ladder";
import { FactoryIntakePicker, intakeSourceBlocked } from "./factory-intake-picker";
import { hasBudget, LimitsEditor, type TuningDraft, tuningDraft } from "./limits-editor";
import { MODE_LABEL, MODES } from "./meta";

export function ExperimentalBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "rounded-full border border-primary/30 px-1.5 py-px text-3xs font-normal text-primary",
        className,
      )}
    >
      experimental
    </span>
  );
}

function Requirement({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2 text-xs" data-ok={ok}>
      <span
        className={cn(
          "mt-px flex size-4 shrink-0 items-center justify-center rounded-full",
          ok ? "bg-status-done/15 text-status-done" : "bg-status-failed/12 text-status-failed",
        )}
      >
        {ok ? <Check className="size-3" /> : <X className="size-3" />}
      </span>
      <span className="min-w-0">{children}</span>
    </li>
  );
}

/**
 * Pick a project's autonomy mode (§10.1). The software and dark factory need
 * a GitHub project, a vision file and limits with a daily budget; the dialog shows what is
 * missing and edits the limits in place.
 */
export function AutonomyDialog({
  project,
  open,
  onOpenChange,
  initialMode,
}: {
  project: Project;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialMode?: AutonomyMode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Autonomy mode</DialogTitle>
          <DialogDescription>
            How much {project.name} runs on its own. Climb one step at a time; protected areas
            always come back to you.
          </DialogDescription>
        </DialogHeader>
        <AutonomyForm
          project={project}
          open={open}
          initialMode={initialMode}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

/** The mode picker as a page section: the project home's Mode tab. */
export function AutonomyPanel({ project }: { project: Project }) {
  return (
    <section className="space-y-4" aria-label="Autonomy mode" data-testid="autonomy-panel">
      <div>
        <h2 className="text-sm font-medium">Autonomy mode</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          How much {project.name} runs on its own. Climb one step at a time; protected areas always
          come back to you.
        </p>
      </div>
      <AutonomyForm project={project} open />
    </section>
  );
}

function AutonomyForm({
  project,
  open,
  initialMode,
  onDone,
}: {
  project: Project;
  open: boolean;
  initialMode?: AutonomyMode;
  /** Called after a save and by Cancel; only the dialog passes it (the tab has nothing to close). */
  onDone?: () => void;
}) {
  const client = useClient();
  const queryClient = useQueryClient();
  const vision = useVision(project.id);
  const [mode, setMode] = useState<AutonomyMode>(initialMode ?? project.autonomyMode);
  const [limits, setLimits] = useState<FactoryLimits>(project.factoryLimits);
  // The Automated Workflow's one source; null until one is picked (the earlier intake runs).
  const [intake, setIntake] = useState<FactoryIntake | null>(project.factoryIntake ?? null);
  // The loop's merge-check tuning (saved with the limits).
  const status = useFactoryStatus(project.id, open);
  const savedTuning = status.data?.tuning;
  const [tuning, setTuning] = useState<TuningDraft | null>(null);
  useEffect(() => {
    if (!open) return;
    setMode(initialMode ?? project.autonomyMode);
    setLimits(project.factoryLimits);
    setIntake(project.factoryIntake ?? null);
  }, [open, initialMode, project.autonomyMode, project.factoryLimits, project.factoryIntake]);
  useEffect(() => {
    if (open && savedTuning) setTuning(tuningDraft(savedTuning));
    if (!open) setTuning(null);
  }, [open, savedTuning]);

  const factory = isFactoryMode(mode);
  const selected = MODES.find((m) => m.id === mode);
  const github = project.kind === "github";
  const visionOk = vision.data?.exists ?? false;
  const budgetOk = hasBudget(limits);
  const workflow = mode === "software_factory";
  const intakeOk = !workflow || !intake || intakeSourceBlocked(project, intake.source) === null;
  const intakeChanged =
    workflow && intake !== null && JSON.stringify(intake) !== JSON.stringify(project.factoryIntake);
  const ready = !factory || (github && visionOk && budgetOk && intakeOk);
  const same = mode === project.autonomyMode;

  const save = useMutation({
    mutationFn: async () => {
      // The source first, so the workflow's first tick already reads only from it.
      if (intakeChanged && intake)
        await client.updateProject(project.id, { factoryIntake: intake });
      return client.factory.setMode(project.id, {
        mode,
        ...(factory ? { limits, ...(tuning ? { tuning } : {}) } : {}),
      });
    },
    onSuccess: (res) => {
      toast.success(
        same ? "Settings saved" : `${project.name} is now in ${MODE_LABEL[res.mode]} mode`,
      );
      void queryClient.invalidateQueries({ queryKey: factoryKeys.all });
      onDone?.();
    },
    onError: (e) => toast.error("Couldn't change the mode", { description: modeErrorText(e) }),
  });

  return (
    <>
      <div className="space-y-2" data-testid="autonomy-modes">
        <AutonomyLadder value={mode} current={project.autonomyMode} onChange={setMode} />
        {selected && (
          <div className="rounded-lg border border-border bg-card px-3 py-2" aria-live="polite">
            <p className="text-[13px] font-medium">{selected.label}</p>
            <p className="mt-0.5 text-2xs leading-relaxed text-muted-foreground">
              {selected.summary}
            </p>
            <p className="mt-1 text-3xs text-muted-foreground/80">
              Finds work: {selected.finds} · Merges: {selected.merges}
            </p>
          </div>
        )}
      </div>
      {factory && (
        <div className="space-y-4 rounded-xl border border-border bg-surface p-4">
          <div>
            <p className="text-[13px] font-medium">Before {MODE_LABEL[mode]} can run</p>
            <ul className="mt-2 space-y-1.5" data-testid="mode-requirements">
              <Requirement ok={github}>
                A GitHub project{" "}
                <span className="text-muted-foreground">
                  {project.kind === "github"
                    ? `(${project.github.owner}/${project.github.repo})`
                    : "— this folder has no GitHub remote, so there are no issues or PRs to merge"}
                </span>
                {project.kind !== "github" && (
                  <CheckRemoteButton projectId={project.id} layout="inline" className="mt-1.5" />
                )}
              </Requirement>
              <Requirement ok={visionOk}>
                A vision file{" "}
                <code className="font-mono text-3xs text-muted-foreground">
                  {project.visionPath}
                </code>{" "}
                {!visionOk && (
                  <Link
                    to="/projects/$projectId/vision"
                    params={{ projectId: project.id }}
                    className="text-primary hover:underline"
                  >
                    Write the vision →
                  </Link>
                )}
              </Requirement>
              <Requirement ok={budgetOk}>
                A daily budget <span className="text-muted-foreground">(set below)</span>
              </Requirement>
            </ul>
            <p className="mt-3 text-3xs leading-relaxed text-muted-foreground">
              Issues are classified as a bug, a feature or a docs change and each runs its own
              pipeline: reproduce, fix and review a bug; analyze, implement and review a feature;
              change the docs. Every pull request carries its test results, and screenshots for UI
              changes.
            </p>
          </div>
          {workflow && (
            <FactoryIntakePicker project={project} value={intake} onChange={setIntake} />
          )}
          <LimitsEditor
            limits={limits}
            onChange={setLimits}
            tuning={tuning ?? undefined}
            onTuningChange={setTuning}
            githubLogin={status.data?.githubLogin ?? null}
            dark={mode === "dark_factory"}
          />
        </div>
      )}
      {!factory && isFactoryMode(project.autonomyMode) && (
        <p className="text-2xs text-muted-foreground">
          Leaving {MODE_LABEL[project.autonomyMode]} stops the factory loop; its open pull requests
          stay open for you.
        </p>
      )}
      <DialogFooter>
        {onDone && (
          <Button variant="outline" onClick={onDone}>
            Cancel
          </Button>
        )}
        <Button
          disabled={!ready || save.isPending || (same && !factory)}
          onClick={() => save.mutate()}
        >
          {same ? "Save settings" : `Switch to ${MODE_LABEL[mode]}`}
        </Button>
      </DialogFooter>
    </>
  );
}

/** The project's mode as a chip in the project header; `onClick` opens the Mode tab. */
export function AutonomyModeButton({
  project,
  onClick,
  toSettings,
}: {
  project: Project;
  /** Run this when pressed. */
  onClick?: () => void;
  /** Or go to the project's Settings tab, where the mode is set. */
  toSettings?: boolean;
}) {
  const className =
    "flex items-center gap-1 rounded-full border border-border px-1.5 py-px hover:border-primary/40 hover:text-foreground pointer-coarse:min-h-10 pointer-coarse:px-3";
  const label = `Autonomy mode: ${MODE_LABEL[project.autonomyMode]}`;
  const content = <>{MODE_LABEL[project.autonomyMode]}</>;
  if (toSettings) {
    return (
      <Link
        to="/projects/$projectId"
        params={{ projectId: project.id }}
        search={{ tab: "settings" }}
        className={className}
        aria-label={label}
        data-testid="autonomy-mode-button"
      >
        {content}
      </Link>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className={className}
      aria-label={label}
      data-testid="autonomy-mode-button"
    >
      {content}
    </button>
  );
}
