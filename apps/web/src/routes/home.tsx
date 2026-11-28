import { Link } from "@tanstack/react-router";
import { Bot, FolderPlus, GitPullRequest, ListChecks, ShieldAlert, Sparkles } from "lucide-react";
import { useState } from "react";
import { RoleChat } from "@/components/orchestration/role-chat";
import { ProjectTile } from "@/components/shell/sidebar/project-group";
import { useSnapshotData } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { useComposerStore } from "@/stores/composer";
import { useUiStore } from "@/stores/ui";
import { InboxPage } from "./inbox";

const suggestions = [
  { icon: Sparkles, text: "What's going on across my projects?" },
  { icon: ListChecks, text: "Triage the open issues in my main project" },
  { icon: ShieldAlert, text: "Run a security audit across all projects" },
  { icon: GitPullRequest, text: "Which pull requests are waiting on me?" },
];

/** Suggestions that fill the composer; shared by Chief's and the Assistant's empty states. */
export function SuggestionGrid({
  draftKey,
  items,
}: {
  draftKey: string;
  items: { icon: typeof Bot; text: string }[];
}) {
  const setText = useComposerStore((s) => s.setText);
  const focus = useComposerStore((s) => s.focus);
  return (
    <div className="relative mt-8 grid w-full max-w-2xl grid-cols-2 gap-2">
      {items.map((s) => (
        <button
          key={s.text}
          type="button"
          onClick={() => {
            setText(draftKey, s.text);
            focus();
          }}
          className="flex items-center gap-3 rounded-xl border border-border bg-card/60 px-3.5 py-3 text-left text-[13px] text-muted-foreground transition-colors hover:border-primary/30 hover:bg-card hover:text-foreground"
        >
          <s.icon className="size-4 shrink-0 text-primary/80" />
          {s.text}
        </button>
      ))}
    </div>
  );
}

function ProjectsStrip() {
  const projects = useSnapshotData((s) => s.projects, []);
  const setAddProject = useUiStore((s) => s.setAddProjectOpen);
  return (
    <div className="relative mt-6 flex max-w-2xl flex-wrap items-center justify-center gap-1.5">
      {projects.map((p) => (
        <Link
          key={p.id}
          to="/projects/$projectId"
          params={{ projectId: p.id }}
          className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-card/60 px-2.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <ProjectTile project={p} /> {p.name}
        </Link>
      ))}
      <button
        type="button"
        onClick={() => setAddProject(true)}
        className="inline-flex h-7 items-center gap-1.5 rounded-full border border-dashed border-border px-2.5 text-xs text-muted-foreground hover:text-foreground"
      >
        <FolderPlus className="size-3.5" /> Add project
      </button>
    </div>
  );
}

function ChiefEmpty({ draftKey }: { draftKey: string }) {
  return (
    <div className="relative flex flex-1 flex-col items-center justify-center px-6 py-10">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(60%_100%_at_50%_0%,var(--glow),transparent)]"
      />
      <div className="relative mb-5 flex size-12 items-center justify-center rounded-2xl border border-border bg-card shadow-sm">
        <Bot className="size-6 text-primary" />
      </div>
      <h2 className="relative text-2xl font-semibold tracking-tight">What should we build?</h2>
      <p className="relative mt-2 max-w-md text-center text-sm text-muted-foreground">
        Talk to Chief. It knows what's running in every project, hands work to the Assistants and
        keeps every step visible in GitHub.
      </p>
      <SuggestionGrid draftKey={draftKey} items={suggestions} />
      <ProjectsStrip />
    </div>
  );
}

type HomePanel = "chief" | "attention";

/** Chief's chat (§8.1). */
function ChiefPanel() {
  return (
    <RoleChat
      kind="orchestrator"
      projectId={null}
      empty={(draftKey) => <ChiefEmpty draftKey={draftKey} />}
    />
  );
}

/** Tabs that stand in for the two panels where they don't fit side by side. */
function PanelTabs({
  panel,
  onChange,
  count,
}: {
  panel: HomePanel;
  onChange: (panel: HomePanel) => void;
  count: number;
}) {
  const tab = (id: HomePanel, label: string) => (
    <button
      key={id}
      type="button"
      role="tab"
      aria-selected={panel === id}
      onClick={() => onChange(id)}
      className={cn(
        "flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md text-xs text-muted-foreground transition-colors hover:text-foreground pointer-coarse:h-10",
        panel === id && "bg-accent text-foreground",
      )}
    >
      {label}
      {id === "attention" && count > 0 && (
        <span className="rounded-full bg-status-waiting px-1.5 text-3xs font-semibold text-black/80 tabular-nums">
          {count}
        </span>
      )}
    </button>
  );
  return (
    <div
      role="tablist"
      aria-label="Home"
      className="flex shrink-0 gap-1 border-b border-border bg-card/40 p-1.5 lg:hidden"
    >
      {tab("chief", "Chief")}
      {tab("attention", "Needs Attention")}
    </div>
  );
}

/**
 * The Home page: Chief's chat on the left and Needs Attention on the right. Below the `lg`
 * width the panels share the screen as two tabs.
 */
export function HomePage() {
  const [panel, setPanel] = useState<HomePanel>("chief");
  const count = useSnapshotData((s) => s.inbox.filter((i) => i.status === "open").length, 0);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="home">
      <PanelTabs panel={panel} onChange={setPanel} count={count} />
      <div className="flex min-h-0 flex-1">
        <section
          aria-label="Chief"
          className={cn(
            "min-w-0 flex-1 flex-col lg:flex lg:basis-1/2",
            panel === "chief" ? "flex" : "hidden",
          )}
        >
          <ChiefPanel />
        </section>
        <section
          aria-label="Needs Attention"
          className={cn(
            "min-w-0 flex-1 flex-col border-border lg:flex lg:basis-1/2 lg:border-l",
            panel === "attention" ? "flex" : "hidden",
          )}
        >
          <InboxPage embedded />
        </section>
      </div>
    </div>
  );
}
