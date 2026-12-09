import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ClipboardList, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/bits";
import { ProjectFrame } from "@/components/project/project-frame";
import { BriefPage } from "@/components/requirements/brief-page";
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
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useClient } from "@/lib/api";
import { ago } from "@/lib/format";
import { requirementsKeys, useBriefs } from "@/lib/requirements";

/**
 * A project's requirements briefs (§12.9): the list, or one brief's page. A brief gathers what a
 * meeting, its chat, documents and links said, and turns it into requirements, then into Jira
 * tickets (or GitHub issues).
 */
export function RequirementsPage({ projectId, briefId }: { projectId: string; briefId?: string }) {
  return (
    <ProjectFrame projectId={projectId} section="requirements">
      {briefId ? (
        <BriefPage projectId={projectId} briefId={briefId} />
      ) : (
        <BriefList projectId={projectId} />
      )}
    </ProjectFrame>
  );
}

function NewBrief({ projectId }: { projectId: string }) {
  const client = useClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (!title.trim()) return;
    setBusy(true);
    try {
      const brief = await client.requirements.create(projectId, title.trim());
      await navigate({
        to: "/projects/$projectId/requirements/$briefId",
        params: { projectId, briefId: brief.id },
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Loan top-up, December workshop"
        aria-label="New brief's title"
        className="w-72"
      />
      <Button type="submit" disabled={busy || !title.trim()}>
        <Plus /> New brief
      </Button>
    </form>
  );
}

function BriefList({ projectId }: { projectId: string }) {
  const { data, isLoading } = useBriefs(projectId);
  const client = useClient();
  const queryClient = useQueryClient();
  const [archiving, setArchiving] = useState<{ id: string; title: string; slug: string } | null>(
    null,
  );
  const archive = useMutation({
    mutationFn: (id: string) => client.requirements.archive(projectId, id, true),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: requirementsKeys.list(projectId),
        exact: true,
      });
      setArchiving(null);
      toast.success("Brief archived");
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
  });
  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 p-4 sm:p-6" data-testid="requirements-list">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Requirements</h2>
          <p className="max-w-xl text-[13px] text-muted-foreground">
            Turn meeting transcripts, chat, documents and links into requirements your team can
            build and test, checked against this project's code. Then raise them as Jira tickets (or
            GitHub issues) and follow their progress.
          </p>
        </div>
        <NewBrief projectId={projectId} />
      </div>
      {isLoading && <Skeleton className="h-24 w-full" />}
      {data?.length === 0 && (
        <EmptyState icon={<ClipboardList />} title="Start your first brief">
          A brief collects what was said and written about one piece of work. Name it, add the
          meeting's transcript and anything else, and the analyst drafts the requirements.
        </EmptyState>
      )}
      {data && data.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {data.map((b) => (
            <li key={b.id} className="flex items-center">
              <Link
                to="/projects/$projectId/requirements/$briefId"
                params={{ projectId, briefId: b.id }}
                className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted/50"
              >
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{b.title}</span>
                <span className="text-2xs text-muted-foreground tabular-nums">
                  {b.sources} sources · {b.accepted}/{b.requirements} accepted
                  {b.openQuestions > 0 && ` · ${b.openQuestions} open questions`}
                  {b.issues > 0 && ` · ${b.issues} issues`}
                </span>
                <span className="text-2xs">
                  {b.working ? (
                    <span className="text-status-running">Analyst working…</span>
                  ) : b.approvedAt ? (
                    <span className="text-status-done">Approved</span>
                  ) : b.requirements > 0 ? (
                    <span className="text-status-waiting">In review</span>
                  ) : (
                    <span className="text-muted-foreground">Gathering</span>
                  )}
                </span>
                <span className="w-24 text-right text-3xs text-muted-foreground">
                  {ago(b.updatedAt)}
                </span>
              </Link>
              <Button
                size="icon-sm"
                variant="ghost"
                className="mr-3 shrink-0"
                aria-label={`Archive ${b.title}`}
                onClick={() => setArchiving(b)}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <AlertDialog open={archiving !== null} onOpenChange={(open) => !open && setArchiving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive {archiving?.title}?</AlertDialogTitle>
            <AlertDialogDescription>
              The brief will disappear from this list, but its data and analyst session will be
              retained. The file{" "}
              <span className="font-mono break-all">
                .codefactory/requirements/{archiving?.slug}.md
              </span>{" "}
              will be deleted if present, including any manual edits. Existing Jira tickets and
              GitHub issues will not be changed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={archive.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={archive.isPending}
              onClick={(event) => {
                event.preventDefault();
                if (archiving) archive.mutate(archiving.id);
              }}
            >
              Archive brief
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
