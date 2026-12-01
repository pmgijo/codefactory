import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, FolderPlus } from "lucide-react";
import type { ReactNode } from "react";
import { SectionLabel } from "@/components/common/bits";
import { lowerFirst } from "@/components/composer/model-picker/logic";
import { MODE_LABEL } from "@/components/factory/meta";
import { Button } from "@/components/ui/button";
import type { AgentReadiness, SetupProgress } from "@/lib/first-run";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

const LINK = "inline-flex items-center gap-1 text-xs text-primary hover:underline";

/** One step: a tick or its number, what to do, and the action that does it. */
function Step({
  n,
  done,
  title,
  optional = false,
  action,
  children,
  id,
}: {
  n: number;
  done: boolean;
  title: string;
  optional?: boolean;
  action?: ReactNode;
  children: ReactNode;
  id: string;
}) {
  return (
    <li
      className="flex gap-3 px-4 py-3.5"
      data-testid={`get-started-${id}`}
      data-done={done ? "true" : "false"}
    >
      <span
        className={cn(
          "mt-px flex size-5 shrink-0 items-center justify-center rounded-full text-3xs font-medium",
          done
            ? "bg-status-done/15 text-status-done"
            : "border border-border text-muted-foreground",
        )}
      >
        {done ? <Check className="size-3" aria-label="Done" /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={cn("text-[13.5px] font-medium", done && "text-muted-foreground")}>
            {title}
          </span>
          {optional && (
            <span className="rounded-full border border-border px-1.5 py-px text-3xs text-muted-foreground">
              Optional
            </span>
          )}
          {action && <span className="ml-auto">{action}</span>}
        </div>
        <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{children}</div>
      </div>
    </li>
  );
}

const names = (list: { displayName: string }[]) => list.map((p) => p.displayName).join(", ");

/** What the agents step says: which can run, or why none can yet. */
export function agentsLine(agents: AgentReadiness): string {
  if (!agents.runnerConnected) return "Waiting for the runner to report its agents.";
  if (!agents.checked) return "Checking which agents are installed and signed in…";
  if (agents.ready.length > 0) return `Ready: ${names(agents.ready)}.`;
  const why = agents.notReady
    .slice(0, 3)
    .map((n) => `${n.provider.displayName} is ${lowerFirst(n.reason)}`)
    .join(", ");
  return why
    ? `None can run yet: ${why}.`
    : "No agent CLI found. Install Claude Code, Codex or another supported agent and sign in.";
}

/**
 * Home's first-run checklist (§13), in place of the empty project list. Each step ticks from
 * live data: projects from the snapshot, agents from the runner, GitHub from its status.
 */
export function GetStarted({ progress }: { progress: SetupProgress }) {
  const openAdd = useUiStore((s) => s.setAddProjectOpen);
  const { agents, github } = progress;
  const hasProject = progress.projects > 0;
  return (
    <section aria-label="Get started" data-testid="home-get-started">
      <SectionLabel className="mb-2">Get started</SectionLabel>
      <ol className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        <Step
          id="project"
          n={1}
          done={hasProject}
          title="Add a project"
          action={
            <Button size="xs" onClick={() => openAdd(true)}>
              <FolderPlus /> Add project
            </Button>
          }
        >
          A folder on this computer or a GitHub repository. Agents work in their own worktrees, so
          your checkout stays as it is.
        </Step>
        <Step
          id="agents"
          n={2}
          done={agents.done}
          title="Check your agents"
          action={
            <Link to="/setup" className={LINK}>
              Set up agents <ArrowRight className="size-3" aria-hidden />
            </Link>
          }
        >
          {agentsLine(agents)}
        </Step>
        <Step
          id="github"
          n={3}
          done={github?.connected === true}
          optional
          title="Connect GitHub"
          action={
            <Link to="/settings/$section" params={{ section: "github" }} className={LINK}>
              GitHub settings <ArrowRight className="size-3" aria-hidden />
            </Link>
          }
        >
          {github === null ? (
            "Checking…"
          ) : github.connected ? (
            `Signed in${github.login ? ` as ${github.login}` : ""}.`
          ) : (
            <>
              Needed for pull requests and the factory. Run{" "}
              <code className="font-mono whitespace-nowrap text-foreground">gh auth login</code> in
              a terminal, then check again.
            </>
          )}
        </Step>
        <Step id="mode" n={4} done={hasProject} title="Choose how much CodeFactory does">
          <ul className="mt-1 space-y-0.5">
            <li>
              <span className="text-foreground">{MODE_LABEL.manual}</span>: you start and steer
              every session.
            </li>
            <li>
              <span className="text-foreground">{MODE_LABEL.assisted}</span>: the Assistant and
              automations find work; you review and merge.
            </li>
            <li>
              <span className="text-foreground">
                {MODE_LABEL.software_factory} or {MODE_LABEL.dark_factory}
              </span>
              : agents turn GitHub issues into pull requests.
            </li>
          </ul>
          <p className="mt-1">Each project has its own, under Settings on its Overview.</p>
        </Step>
      </ol>
    </section>
  );
}
