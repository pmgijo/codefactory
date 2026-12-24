import { githubPrId, type Session } from "@codefactory/contracts";
import { useQuery } from "@tanstack/react-query";
import { CircleDot, ExternalLink, GitPullRequest, ScanSearch } from "lucide-react";
import { type ReactNode, useState } from "react";
import { EmptyState } from "@/components/common/bits";
import { SessionGateRail } from "@/components/gate-rail/session-rail";
import { GithubUnavailable, LabelChip } from "@/components/github/github-bits";
import { PrDetailsView } from "@/components/github/pr-details";
import { CheckRemoteButton } from "@/components/github/remote-check";
import { Markdown } from "@/components/thread/markdown";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useClient } from "@/lib/api";
import { platform } from "@/lib/platform";
import { useProject, useSession } from "@/lib/queries";
import { useSessionActions } from "@/lib/session-actions";
import { carriesWork } from "@/lib/session-rail";
import { cn } from "@/lib/utils";
import { useAskForPullRequest, usePullRequestOffer } from "./open-pr";
import { PrRequestedButton } from "./open-pr-controls";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-2xs font-medium tracking-wider text-muted-foreground uppercase">
        {title}
      </h3>
      {children}
    </section>
  );
}

function IssueSection({ projectId, number }: { projectId: string; number: number }) {
  const client = useClient();
  const { data: issue, isLoading } = useQuery({
    queryKey: ["github", "issue", projectId, number],
    queryFn: () => client.github.issue(projectId, number),
  });
  if (isLoading) return <Skeleton className="h-16" />;
  if (!issue) return null;
  return (
    <Section title="Issue">
      <button
        type="button"
        onClick={() => platform.openExternal(issue.url)}
        className="group flex w-full items-start gap-2 text-left"
      >
        <CircleDot
          className={
            issue.state === "open"
              ? "mt-0.5 size-4 shrink-0 text-status-done"
              : "mt-0.5 size-4 shrink-0 text-chart-4"
          }
        />
        <span className="flex-1 text-[14px] font-medium group-hover:underline">
          {issue.title} <span className="font-normal text-muted-foreground">#{issue.number}</span>
        </span>
        <ExternalLink className="size-3.5 text-muted-foreground" />
      </button>
      <div className="flex flex-wrap gap-1.5">
        {issue.labels.map((l) => (
          <LabelChip key={l} name={l} />
        ))}
      </div>
      {issue.body && <Markdown className="markdown-panel">{issue.body}</Markdown>}
    </Section>
  );
}

/**
 * "Review with another agent" beside the session's pull request (§9): a read-only second opinion
 * on its changes before it merges. Not offered for a review session itself.
 */
function ReviewPrButton({ session }: { session: Session }) {
  const actions = useSessionActions(session);
  if (!actions.canReview) return null;
  return (
    <div className="mt-3 flex flex-col items-start gap-1">
      <Button
        size="sm"
        variant="outline"
        disabled={actions.reviewBlocked !== null}
        onClick={() => actions.review()}
      >
        <ScanSearch /> Review with another agent
      </Button>
      <span className="text-2xs text-muted-foreground">
        {actions.reviewBlocked ?? "A read-only second opinion on its changes, before you merge"}
      </span>
    </div>
  );
}

/**
 * The gate rail of the session's work above its pull request (§16.4): where the work stands
 * between Clarify (for a session from an issue), Implement, Gates, Review and Merge. Nothing for a
 * session that carries no work.
 */
function RailSection({ session }: { session: Session }) {
  if (!carriesWork(session)) return null;
  return (
    <Section title="Gates and review">
      <SessionGateRail session={session} layout="steps" />
    </Section>
  );
}

/** The session's linked issue and pull request with live status (§9). */
export function GitHubPanel({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const session = useSession(sessionId);
  const project = useProject(session?.projectId);
  const localOnly = project?.kind === "local";
  const { data, isLoading, error } = useQuery({
    queryKey: ["github", "session", sessionId],
    queryFn: () => client.github.session(sessionId),
    enabled: !localOnly,
    refetchInterval: 30_000,
  });
  const offer = usePullRequestOffer(sessionId);
  const askForPr = useAskForPullRequest(sessionId);
  // The newest PR shows unless an earlier one of the session's is picked.
  const [picked, setPicked] = useState<number | null>(null);

  if (project?.kind === "local") {
    return (
      <GithubUnavailable
        localOnly
        className="m-4"
        action={<CheckRemoteButton projectId={project.id} />}
      />
    );
  }
  if (isLoading)
    return (
      <div className="space-y-2 p-4">
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-20" />
      </div>
    );
  if (error) return <p className="p-4 text-xs text-status-failed">{error.message}</p>;
  if (data && !data.connection.connected)
    return <GithubUnavailable connection={data.connection} className="m-4" />;
  if (!data?.issue && !data?.pr) {
    return (
      <EmptyState
        icon={<GitPullRequest />}
        title="No issue or PR linked"
        className="h-full"
        action={
          offer.requested ? (
            <PrRequestedButton requested={offer.requested} size="sm" />
          ) : (
            offer.canAsk && (
              <Button size="sm" onClick={askForPr}>
                <GitPullRequest /> Open pull request
              </Button>
            )
          )
        }
      >
        {offer.requested === "queued"
          ? "The agent was asked to open a pull request. The request is queued behind the running turn, and the PR appears here once it's open."
          : offer.requested === "sent"
            ? "The agent was asked to open a pull request. It appears here once it's open."
            : "Sessions started from an issue link it here. When the work is ready, ask the agent to open a pull request and it appears here."}
      </EmptyState>
    );
  }
  return (
    <div className="h-full space-y-6 overflow-y-auto p-4 scroll-thin">
      {/* Before its pull request too: a session from an issue clarifies it first. */}
      {session && <RailSection session={session} />}
      {data.pr && (
        <Section title={data.earlier.length > 0 ? "Pull requests" : "Pull request"}>
          {data.earlier.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-1.5" data-testid="session-pr-picker">
              {[data.pr, ...data.earlier].map((p, i) => {
                const current = (picked ?? data.pr?.number) === p.number;
                return (
                  <button
                    key={p.number}
                    type="button"
                    onClick={() => setPicked(i === 0 ? null : p.number)}
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-2xs",
                      current
                        ? "border-primary bg-primary/10 text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                    title={p.title}
                    aria-pressed={current}
                  >
                    #{p.number}
                    {i === 0 ? " (newest)" : ""}
                  </button>
                );
              })}
            </div>
          )}
          <PrDetailsView
            prId={githubPrId(data.pr.projectId, picked ?? data.pr.number)}
            showSession={false}
          />
          {session && <ReviewPrButton session={session} />}
        </Section>
      )}
      {data.issue && session?.projectId && (
        <IssueSection projectId={session.projectId} number={data.issue.number} />
      )}
    </div>
  );
}
