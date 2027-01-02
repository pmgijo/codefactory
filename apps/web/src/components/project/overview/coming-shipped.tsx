import type { FactoryWorkItem, GithubPr, ScheduledRun, StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { CalendarClock, GitMerge, ListTodo } from "lucide-react";
import { formatAt } from "@/lib/cron";
import { ago, until } from "@/lib/format";
import { type StoryRow, storyRows } from "@/lib/studio-backlog";
import { plainPrTitle, rowLink, Section } from "./section";

const SHOWN = 5;
const IMPACT = { high: 0, medium: 1, low: 2 } as const;

/** Accepted stories not sent yet, highest impact first: the order they are sent in. */
export function readyStories(view: StudioView): StoryRow[] {
  const rank = (r: StoryRow) => (r.capability.gap ? IMPACT[r.capability.gap.impact] : 3);
  return storyRows(view.doc, {})
    .filter((r) => r.story.status === "accepted")
    .sort((a, b) => rank(a) - rank(b));
}

/** How many scheduled runs show: the next few, whatever the queue holds. */
const RUNS = 3;

/** What comes next: the factory's queue, accepted stories to send, and scheduled automations. */
export function ComingUp({
  projectId,
  queued,
  stories,
  runs,
}: {
  projectId: string;
  queued: FactoryWorkItem[];
  stories: StoryRow[];
  runs: ScheduledRun[];
}) {
  const rows = [
    ...queued.map((i) => (
      <li key={i.id}>
        <Link
          to="/projects/$projectId/factory/$itemId"
          params={{ projectId, itemId: i.id }}
          className={rowLink}
        >
          <ListTodo className="size-3.5 shrink-0 text-status-running" />
          <span className="truncate">{i.title}</span>
          <span className="ml-auto shrink-0 text-2xs text-muted-foreground">Queued</span>
        </Link>
      </li>
    )),
    ...stories.map((r) => (
      <li key={r.story.id}>
        <Link
          to="/projects/$projectId/studio"
          params={{ projectId }}
          search={{ page: "backlog", mode: "list" }}
          className={rowLink}
        >
          <ListTodo className="size-3.5 shrink-0 text-primary" />
          <span className="truncate">{r.story.title}</span>
          <span className="ml-auto shrink-0 text-2xs text-muted-foreground">Ready to send</span>
        </Link>
      </li>
    )),
  ];
  return (
    <Section
      label="Coming up"
      testId="overview-coming"
      more={
        stories.length > 0 && (
          <Link
            to="/projects/$projectId/studio"
            params={{ projectId }}
            search={{ page: "backlog" }}
          >
            Backlog →
          </Link>
        )
      }
    >
      {rows.slice(0, SHOWN)}
      {runs.slice(0, RUNS).map((r) => (
        <li key={`${r.automationId}-${r.at}`}>
          <Link
            to="/projects/$projectId/automations/$automationId"
            params={{ projectId, automationId: r.automationId }}
            className={rowLink}
            title={formatAt(r.at)}
          >
            <CalendarClock className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{r.name}</span>
            <span className="ml-auto shrink-0 text-2xs text-muted-foreground tabular-nums">
              {until(r.at)}
            </span>
          </Link>
        </li>
      ))}
    </Section>
  );
}

/** The latest merged pull requests, newest first. */
export function Shipped({ projectId, prs }: { projectId: string; prs: GithubPr[] }) {
  return (
    <Section
      label="Recently shipped"
      testId="overview-shipped"
      more={
        <Link to="/projects/$projectId" params={{ projectId }} search={{ tab: "github" }}>
          Pull requests →
        </Link>
      }
    >
      {prs.slice(0, SHOWN).map((p) => (
        <li key={p.id}>
          <a href={p.url} target="_blank" rel="noreferrer" className={rowLink}>
            <GitMerge className="size-3.5 shrink-0 text-status-done" />
            <span className="truncate" title={p.title}>
              {plainPrTitle(p.title)}
            </span>
            <span className="ml-auto shrink-0 text-2xs text-muted-foreground tabular-nums">
              #{p.number} · {p.mergedAt && ago(p.mergedAt)}
            </span>
          </a>
        </li>
      ))}
    </Section>
  );
}
