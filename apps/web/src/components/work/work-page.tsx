import { isFactoryMode, jiraTaskIsMine, type Project, type Session } from "@codefactory/contracts";
import { useQuery } from "@tanstack/react-query";
import { CircleDot, Inbox, RefreshCw, Search, SquareKanban } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { EmptyState } from "@/components/common/bits";
import { useStartFromIssue } from "@/components/github/issue-start";
import { JiraSignIn } from "@/components/jira/jira-settings";
import { useStartFromJira } from "@/components/jira/jira-start";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useClient } from "@/lib/api";
import { useFactoryStatus } from "@/lib/factory";
import { useJiraRefresh, useJiraStatus, useJiraTasks } from "@/lib/jira";
import { useSnapshotData } from "@/lib/queries";
import { cn } from "@/lib/utils";
import {
  fromIssue,
  fromJira,
  type WorkFilter,
  type WorkItem,
  type WorkSource,
  workMatches,
  workStatus,
} from "@/lib/work-items";
import { activeFilters, applyView } from "@/lib/work-view";
import { ColumnViewMenus, useColumnView } from "./column-view-menus";
import { SpecSheet } from "./spec-sheet";
import { WorkRow } from "./work-row";

const NO_SESSIONS: Session[] = [];

const FILTERS: { id: WorkFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "needs_me", label: "Needs me" },
  { id: "not_started", label: "Not started" },
  { id: "in_progress", label: "In progress" },
  { id: "mine", label: "Mine" },
];

/**
 * The project's GitHub issues tab, or its Jira tab (§13): the open issues or tasks, each with
 * where its work stands. Start opens New session with the item linked and Spec first on; a spec
 * waiting for review opens in a side panel to edit and approve. In a factory mode an issue the
 * factory took shows its stage instead. A Jira task opens to its details and description.
 */
export function WorkPage({ project, source }: { project: Project; source: WorkSource }) {
  const client = useClient();
  const github = source === "github" && project.kind === "github";
  const jira = source === "jira" && Boolean(project.jira);
  const sessions = useSnapshotData(
    (s) => s.sessions.filter((x) => x.projectId === project.id),
    NO_SESSIONS,
  );
  const factory = isFactoryMode(project.autonomyMode);
  const factoryStatus = useFactoryStatus(project.id, factory);
  const factoryItems = useMemo(() => {
    const d = factoryStatus.data;
    return d ? [...d.backlog, ...d.inProgress, ...d.recent] : [];
  }, [factoryStatus.data]);
  const issues = useQuery({
    queryKey: ["github", "issues", project.id, "open"],
    queryFn: () => client.github.issues(project.id, "open"),
    enabled: github,
  });
  const jiraTasks = useJiraTasks(project.id);
  const jiraStatus = useJiraStatus();
  const refreshJira = useJiraRefresh(project.id);
  const startIssue = useStartFromIssue(project.id);
  const startTask = useStartFromJira(project.id);
  const [filter, setFilter] = useState<WorkFilter>("all");
  const [query, setQuery] = useState("");
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [githubView, setGithubView] = useColumnView(project.id, "github");
  const [jiraView, setJiraView] = useColumnView(project.id, "jira");

  const me = jiraTasks.data?.me ?? null;
  const githubItems = (issues.data?.issues ?? []).map(fromIssue);
  const jiraItems = jira
    ? (jiraTasks.data?.tasks ?? []).map((t) => fromJira(t, jiraTaskIsMine(t, me)))
    : [];
  const withStatus = (items: WorkItem[]) =>
    items.map((item) => ({ item, status: workStatus(item, sessions, factoryItems) }));
  const all = [...withStatus(githubItems), ...withStatus(jiraItems)];
  const needsMe = all.reduce(
    (n, x) => n + (x.status.kind === "spec_review" ? x.status.waiting : 0),
    0,
  );
  // Each column's own filters and sort first, then the status filter and search across both.
  const githubShown = applyView("github", githubItems, githubView, me);
  const jiraShown = applyView("jira", jiraItems, jiraView, me);
  const shown = (items: WorkItem[]) =>
    withStatus(items).filter(({ item, status }) => workMatches(item, status, filter, query));

  const start = (item: WorkItem) => {
    if (item.github) startIssue(item.github, { specFirst: true });
    else if (item.jira) startTask(item.jira, { specFirst: true });
  };

  if (!github && !jira) {
    return (
      <EmptyState icon={<Inbox />} title="Nothing to pick work from yet" className="py-16">
        {source === "github"
          ? "This tab lists the project's open GitHub issues. Connect the project to GitHub, or link a Jira space under Settings for a Jira tab."
          : "Link a Jira space under Settings to list its tasks here."}
      </EmptyState>
    );
  }

  const list = (items: WorkItem[], empty: string, narrowed: boolean) => {
    const rows = shown(items);
    if (rows.length === 0) {
      return (
        <p className="px-3 py-8 text-center text-xs text-muted-foreground">
          {query || filter !== "all" || narrowed ? "Nothing matches." : empty}
        </p>
      );
    }
    return (
      <ul className="divide-y divide-border">
        {rows.map(({ item, status }) => (
          <WorkRow
            key={item.workKey}
            item={item}
            status={status}
            projectId={project.id}
            onStart={() => start(item)}
            onReview={(s) => setReviewing(s.id)}
          />
        ))}
      </ul>
    );
  };

  return (
    <div className="space-y-4" data-testid="work-page">
      <div className="flex flex-wrap items-center gap-2">
        <fieldset className="m-0 flex flex-wrap gap-1 border-0 p-0">
          <legend className="sr-only">Show</legend>
          {FILTERS.filter((f) => f.id !== "mine" || jira).map((f) => (
            <Button
              key={f.id}
              size="xs"
              variant={filter === f.id ? "secondary" : "ghost"}
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
              {f.id === "needs_me" && needsMe > 0 && (
                <span className="ml-0.5 rounded-full bg-status-waiting px-1.5 text-3xs font-semibold text-white">
                  {needsMe}
                </span>
              )}
            </Button>
          ))}
        </fieldset>
        <div className="relative ml-auto w-full max-w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={github ? "Search issues" : "Search tasks"}
            className="h-8 pl-8 text-xs"
            aria-label={github ? "Search issues" : "Search tasks"}
          />
        </div>
      </div>
      {factory && (
        <p className="text-2xs text-muted-foreground">
          This project runs as a factory: it takes issues up by itself, and each one it took shows
          its stage. You can still start any of them yourself.
        </p>
      )}

      <div className="grid gap-4">
        {github && (
          <Column
            icon={<CircleDot className="size-4 text-status-done" />}
            title="GitHub issues"
            count={githubItems.length}
            shownCount={shown(githubShown).length}
            action={
              <ColumnViewMenus
                source="github"
                items={githubItems}
                me={me}
                view={githubView}
                onChange={setGithubView}
              />
            }
          >
            {issues.isLoading ? (
              <Skeleton className="m-3 h-32" />
            ) : (
              list(githubShown, "No open issues.", activeFilters(githubView) > 0)
            )}
          </Column>
        )}
        {jira && (
          <Column
            icon={<SquareKanban className="size-4 text-chart-2" />}
            title={`Jira · ${project.jira?.projectKey ?? ""}`}
            count={jiraItems.length}
            shownCount={shown(jiraShown).length}
            action={
              <>
                <ColumnViewMenus
                  source="jira"
                  items={jiraItems}
                  me={me}
                  view={jiraView}
                  onChange={setJiraView}
                />
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={refreshJira.isPending}
                  onClick={() => refreshJira.mutate()}
                  aria-label="Refresh Jira tasks"
                >
                  <RefreshCw className={cn(refreshJira.isPending && "motion-safe:animate-spin")} />
                </Button>
              </>
            }
          >
            {jiraStatus.data && jiraStatus.data.state !== "connected" ? (
              <JiraSignIn />
            ) : jiraTasks.isLoading ? (
              <Skeleton className="m-3 h-32" />
            ) : (
              list(
                jiraShown,
                "No open tasks match this project's link.",
                activeFilters(jiraView) > 0,
              )
            )}
          </Column>
        )}
      </div>

      <SpecSheet sessionId={reviewing} onClose={() => setReviewing(null)} />
    </div>
  );
}

function Column({
  icon,
  title,
  count,
  shownCount,
  action,
  children,
}: {
  icon: ReactNode;
  title: string;
  count: number;
  /** How many rows the filters and search leave; "8 of 23" when fewer than `count`. */
  shownCount: number;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card" aria-label={title}>
      <header className="flex items-center gap-2 border-b border-border bg-muted/30 px-3 py-2">
        {icon}
        <h2 className="text-[13px] font-semibold">{title}</h2>
        <span className="text-3xs text-muted-foreground tabular-nums" data-testid="column-count">
          {shownCount < count ? `${shownCount} of ${count}` : count}
        </span>
        <div className="ml-auto flex items-center gap-1">{action}</div>
      </header>
      {children}
    </section>
  );
}
