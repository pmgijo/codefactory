import {
  type InboxItem,
  inboxWaitsOnYou,
  isFactoryMode,
  type Project,
} from "@codefactory/contracts";
import { useQuery } from "@tanstack/react-query";
import { EmptySessions } from "@/components/project/empty-sessions";
import { WorkFlow } from "@/components/project/work-flow";
import { ProjectSpendStrip } from "@/components/usage/project-spend-strip";
import { useClient } from "@/lib/api";
import { useAutomations, useUpcomingRuns } from "@/lib/automations";
import { useFactoryStatus } from "@/lib/factory";
import { groupInbox } from "@/lib/inbox";
import { useOverview } from "@/lib/overview";
import { useSnapshotData } from "@/lib/queries";
import { activeSessions } from "@/lib/session-filter";
import { useStudio } from "@/lib/studio";
import { ComingUp, readyStories, Shipped } from "./coming-shipped";
import { ProjectNeedsYou } from "./needs-you";
import { projectStats, StatsRow } from "./stats-row";
import { StatusCard } from "./status-card";
import { nowCount, WorkNow, workNow } from "./work-now";

const NO_ITEMS: InboxItem[] = [];

/** The project's pull requests in one state, sharing the Pull requests page's cache. */
function usePrs(project: Project, state: "open" | "closed") {
  const client = useClient();
  const { data } = useQuery({
    queryKey: ["github", "prs", project.id, state],
    queryFn: () => client.github.prs(project.id, state),
    enabled: project.kind === "github",
  });
  return data?.prs ?? [];
}

/**
 * A project's Overview, its landing page (§13): where the product stands and the next thing to
 * do, what needs you, what is in progress, what gets built next, what shipped, and the spend.
 * A block with nothing in it is left out, so a new project shows only how to start.
 */
export function ProjectHome({ project }: { project: Project }) {
  const overview = useOverview().data?.projects.find((p) => p.projectId === project.id);
  const analysis = overview?.analysis ?? null;
  const { data: view } = useStudio(project.id, analysis !== null);
  const factoryMode = isFactoryMode(project.autonomyMode);
  const factory = useFactoryStatus(project.id, factoryMode).data;
  const sessions = useSnapshotData((s) => activeSessions(s.sessions, project.id), []);
  const inbox = useSnapshotData((s) => s.inbox, NO_ITEMS);
  const open = usePrs(project, "open");
  const merged = usePrs(project, "closed")
    .filter((p) => p.mergedAt)
    .sort((a, b) => Date.parse(b.mergedAt ?? "") - Date.parse(a.mergedAt ?? ""));

  // Notices stay in the Inbox: only what waits for an answer belongs here.
  const items = groupInbox(
    inbox.filter((i) => i.projectId === project.id && inboxWaitsOnYou(i)),
  ).flatMap((g) => g.items);
  const work = workNow(sessions, factory?.inProgress ?? [], open);
  const queued = factory?.backlog ?? [];
  const stories = analysis && view ? readyStories(view) : [];
  const decisions = analysis?.decisions ?? 0;
  const automations =
    useAutomations(project.id).data?.automations.filter((a) => a.states[0]?.enabled).length ?? 0;
  const runs = (useUpcomingRuns(project.id).data ?? []).filter((r) => !r.skipped);
  const stats = projectStats({
    sessions,
    open,
    merged: overview?.prs.merged ?? 0,
    factory,
    automations,
  });
  const busy = nowCount(work) > 0;
  const waits = items.length + decisions > 0;
  const coming = queued.length + stories.length + runs.length > 0;
  // What to do on the left, what happened on the right; one side alone takes the whole width.
  const left = (waits || coming) && (
    <div className="min-w-0 flex-1 space-y-5">
      {waits && (
        <ProjectNeedsYou
          projectId={project.id}
          items={items}
          view={analysis ? view : undefined}
          decisions={decisions}
        />
      )}
      {coming && <ComingUp projectId={project.id} queued={queued} stories={stories} runs={runs} />}
    </div>
  );
  const right = (busy || merged.length > 0) && (
    <div className="min-w-0 flex-1 space-y-5">
      {busy && <WorkNow projectId={project.id} work={work} />}
      {merged.length > 0 && <Shipped projectId={project.id} prs={merged} />}
    </div>
  );
  return (
    <div className="space-y-5" data-testid="project-overview">
      {overview && <StatusCard project={project} overview={overview} view={view} />}
      {factoryMode && <WorkFlow projectId={project.id} />}
      <StatsRow projectId={project.id} stats={stats} />
      {(left || right) && (
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
          {left}
          {right}
        </div>
      )}
      {!busy && !analysis && <EmptySessions projectId={project.id} />}
      <ProjectSpendStrip projectId={project.id} />
    </div>
  );
}
