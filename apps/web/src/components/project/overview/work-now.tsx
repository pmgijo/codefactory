import type { FactoryWorkItem, GithubPr, Session } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { Factory, GitPullRequest } from "lucide-react";
import { StatusDot } from "@/components/common/status-dot";
import { STAGE_LABEL } from "@/components/factory/meta";
import { ageShort, statusLabel, statusTone } from "@/lib/format";
import { plainPrTitle, rowLink, Section } from "./section";

const SHOWN = 5;

export interface NowWork {
  sessions: Session[];
  /** The factory's work that none of those sessions stands for. */
  items: FactoryWorkItem[];
  /** Open pull requests that neither a session nor an item above stands for. */
  prs: GithubPr[];
}

/** The project's work in progress, each piece once: a session, its issue and its PR are one. */
export function workNow(
  sessions: Session[],
  inProgress: FactoryWorkItem[],
  open: GithubPr[],
): NowWork {
  const rank = (s: Session) => (statusTone[s.status] === "running" ? 0 : 1);
  const sorted = [...sessions].sort(
    (a, b) => rank(a) - rank(b) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  );
  const ids = new Set(sorted.map((s) => s.id));
  const has = (id: string | null) => id !== null && ids.has(id);
  const items = inProgress.filter(
    (i) => !has(i.sessionId) && !has(i.activeSessionId) && !has(i.reviewerSessionId),
  );
  const shown = new Set<number>();
  for (const s of sorted) if (s.pr) shown.add(s.pr.number);
  for (const i of inProgress) if (i.pr) shown.add(i.pr.number);
  return {
    sessions: sorted,
    items,
    prs: open.filter((p) => !has(p.sessionId) && !shown.has(p.number)),
  };
}

export const nowCount = (w: NowWork) => w.sessions.length + w.items.length + w.prs.length;

/** What is under way: sessions (working ones first), the factory's items and open pull requests. */
export function WorkNow({ projectId, work }: { projectId: string; work: NowWork }) {
  const params = { projectId };
  const total = nowCount(work);
  const rows = [
    ...work.sessions.map((s) => (
      <li key={s.id}>
        <Link to="/sessions/$sessionId" params={{ sessionId: s.id }} className={rowLink}>
          <StatusDot status={s.status} />
          <span className="truncate">{s.title ?? s.purpose}</span>
          <span className="ml-auto shrink-0 text-2xs text-muted-foreground tabular-nums">
            {statusLabel[s.status]} · {ageShort(s.updatedAt)}
          </span>
        </Link>
      </li>
    )),
    ...work.items.map((i) => (
      <li key={i.id}>
        <Link
          to="/projects/$projectId/factory/$itemId"
          params={{ projectId, itemId: i.id }}
          className={rowLink}
        >
          <Factory className="size-3.5 shrink-0 text-status-running" />
          <span className="truncate">{i.title}</span>
          <span className="ml-auto shrink-0 text-2xs text-muted-foreground">
            {STAGE_LABEL[i.stage].label}
          </span>
        </Link>
      </li>
    )),
    ...work.prs.map((p) => (
      <li key={p.id}>
        <a href={p.url} target="_blank" rel="noreferrer" className={rowLink}>
          <GitPullRequest className="size-3.5 shrink-0 text-status-running" />
          <span className="truncate" title={p.title}>
            {plainPrTitle(p.title)}
          </span>
          <span className="ml-auto shrink-0 text-2xs text-muted-foreground tabular-nums">
            #{p.number} {p.state === "draft" ? "draft" : "open"}
          </span>
        </a>
      </li>
    )),
  ];
  return (
    <Section
      label="Open work"
      count={total}
      testId="overview-now"
      more={
        work.sessions.length > 0 ? (
          <Link to="/projects/$projectId" params={params} search={{ tab: "sessions" }}>
            All sessions →
          </Link>
        ) : (
          work.prs.length > 0 && (
            <Link to="/projects/$projectId" params={params} search={{ tab: "github" }}>
              Pull requests →
            </Link>
          )
        )
      }
    >
      {rows.slice(0, SHOWN)}
      {total > SHOWN && (
        <li className="px-3 py-1.5 text-center text-2xs text-muted-foreground">
          and {total - SHOWN} more
        </li>
      )}
    </Section>
  );
}
