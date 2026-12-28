import type {
  StudioEpic,
  StudioStory,
  StudioStoryProgress,
  UpdateStudioStoryRequest,
} from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ExternalLink, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useStudioAction } from "@/lib/studio";
import { STAGE_DOT, STAGE_LABEL, type StoryStage, storyStage } from "@/lib/studio-backlog";
import { cn } from "@/lib/utils";
import { DecideButton } from "./decide-buttons";

/** A story's stage as a dot and a word. */
export function StageChip({ stage, className }: { stage: StoryStage; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-2xs whitespace-nowrap text-muted-foreground",
        className,
      )}
    >
      <span className={cn("size-1.5 rounded-full", STAGE_DOT[stage])} aria-hidden="true" />
      {STAGE_LABEL[stage]}
    </span>
  );
}

/** Where an epic comes from, in a few words. */
export function sourceLabel(epic: StudioEpic): string {
  const { kind, label } = epic.source;
  if (kind === "brainstorm") return label ? `Brainstorm: ${label}` : "A brainstorm";
  if (label) return label;
  return kind === "goal" ? "A vision goal" : kind === "source" ? "A source" : "The code";
}

/** The story's factory work item, pull request and session, once handed. */
function FactoryLinks({
  projectId,
  story,
  progress,
}: {
  projectId: string;
  story: StudioStory;
  progress?: StudioStoryProgress;
}) {
  if (!story.factoryItemId && !story.issue) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {story.factoryItemId ? (
        <Link
          to="/projects/$projectId/factory/$itemId"
          params={{ projectId, itemId: story.factoryItemId }}
          className="text-muted-foreground hover:text-foreground"
        >
          In the factory
        </Link>
      ) : (
        story.issue && (
          <a
            href={story.issue.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
          >
            Issue #{story.issue.number} <ExternalLink className="size-3" />
          </a>
        )
      )}
      {story.jira && (
        <a
          href={story.jira.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
        >
          {story.jira.key} <ExternalLink className="size-3" />
        </a>
      )}
      {progress?.pr && (
        <a
          href={progress.pr.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
        >
          PR #{progress.pr.number} <ExternalLink className="size-3" />
        </a>
      )}
      {progress?.sessionId && (
        <Link
          to="/sessions/$sessionId"
          params={{ sessionId: progress.sessionId }}
          className="text-muted-foreground hover:text-foreground"
        >
          Factory session
        </Link>
      )}
    </div>
  );
}

/**
 * One story: its title, summary and acceptance criteria (editable until it's handed to the
 * factory), and the decision on it.
 */
export function StoryDetail({
  projectId,
  epic,
  story,
  progress,
}: {
  projectId: string;
  epic: StudioEpic;
  story: StudioStory;
  progress?: StudioStoryProgress;
}) {
  const [title, setTitle] = useState(story.title);
  const [summary, setSummary] = useState(story.summary);
  const [criteria, setCriteria] = useState(story.acceptanceCriteria.join("\n"));
  useEffect(() => {
    setTitle(story.title);
    setSummary(story.summary);
    setCriteria(story.acceptanceCriteria.join("\n"));
  }, [story.title, story.summary, story.acceptanceCriteria]);
  const update = useStudioAction(projectId, (c, id, req: UpdateStudioStoryRequest) =>
    c.studio.updateStory(id, story.id, req),
  );
  const handed = story.status === "handed";
  const lines = criteria
    .split("\n")
    .map((l) => l.replace(/^[-*]\s*/, "").trim())
    .filter(Boolean);
  const dirty =
    title.trim() !== story.title ||
    summary.trim() !== story.summary ||
    lines.join("\n") !== story.acceptanceCriteria.join("\n");
  const save = (status?: UpdateStudioStoryRequest["status"]) =>
    update.mutate({
      ...(dirty ? { title: title.trim(), summary: summary.trim(), acceptanceCriteria: lines } : {}),
      ...(status ? { status } : {}),
    });
  const stage = storyStage(story, progress);
  return (
    <div className="space-y-3" data-testid="studio-story">
      <div className="flex items-center gap-2">
        <StageChip stage={stage} />
        <span className="truncate text-2xs text-muted-foreground">Source: {sourceLabel(epic)}</span>
      </div>
      {handed ? (
        <>
          <p className="text-sm font-medium">{story.title}</p>
          {story.summary && <p className="text-xs text-muted-foreground">{story.summary}</p>}
          <ul className="space-y-1">
            {story.acceptanceCriteria.map((c) => (
              <li key={c} className="flex gap-2 text-xs">
                <span className="text-muted-foreground">•</span>
                {c}
              </li>
            ))}
          </ul>
          <FactoryLinks projectId={projectId} story={story} progress={progress} />
        </>
      ) : (
        <>
          <Input
            aria-label="Story title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <Textarea
            aria-label="Story summary"
            placeholder="What it is and why"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            rows={2}
            className="text-xs"
          />
          <div className="space-y-1">
            <p className="text-2xs font-medium text-muted-foreground">
              Acceptance criteria, one per line
            </p>
            <Textarea
              aria-label="Acceptance criteria"
              value={criteria}
              onChange={(e) => setCriteria(e.target.value)}
              rows={Math.max(3, lines.length + 1)}
              className="text-xs"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {story.status !== "accepted" && (
              <DecideButton
                kind="accept"
                size="sm"
                disabled={update.isPending}
                onClick={() => save("accepted")}
              />
            )}
            {story.status !== "rejected" && (
              <DecideButton
                kind="reject"
                size="sm"
                disabled={update.isPending}
                onClick={() => save("rejected")}
              />
            )}
            {story.status !== "proposed" && (
              <Button
                size="sm"
                variant="ghost"
                disabled={update.isPending}
                onClick={() => save("proposed")}
              >
                <RotateCcw /> Back to decide
              </Button>
            )}
            {dirty && (
              <Button size="sm" variant="ghost" disabled={update.isPending} onClick={() => save()}>
                Save changes
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
