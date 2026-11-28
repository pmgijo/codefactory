import type { ContextImportBudget, Session, Snapshot } from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Globe } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/bits";
import { type ImportCard, importBoard, importSessionIds } from "@/components/context-import/board";
import { ImportBoardView } from "@/components/context-import/import-board";
import { ImportHeader } from "@/components/context-import/import-header";
import { ImportSheet } from "@/components/context-import/import-sheet";
import { ResumeImportDialog } from "@/components/context-import/resume-dialog";
import { useNow } from "@/components/factory-view/hooks";
import type { SessionInfo } from "@/components/factory-view/stages";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useClient } from "@/lib/api";
import { contextKeys, useContextImport } from "@/lib/context";
import { useProject, useSessionLookups, useSnapshotData } from "@/lib/queries";

const noProviders: Snapshot["runner"]["providers"] = [];

/**
 * The import view (§12.7): a live board of one site import. The stages are columns, every topic
 * is a card on the stage it is in, with the agent that has it, what it is doing and what it
 * cost, and a lane of what waits on a person. The import's changes arrive over the WebSocket.
 */
export function ContextImportPage({
  projectId,
  importId,
}: {
  projectId: string;
  importId: string;
}) {
  const client = useClient();
  const queryClient = useQueryClient();
  const project = useProject(projectId);
  const { data: view, error } = useContextImport(projectId, importId);
  const ids = useMemo(() => (view ? importSessionIds(view.import) : []), [view]);
  // Finished stages' sessions are archived and may be out of the snapshot (§6).
  const found = useSessionLookups(ids);
  const providers = useSnapshotData((s) => s.runner.providers, noProviders);
  const sessions = useMemo(() => {
    const names = new Map(providers.map((p) => [p.id, p.displayName]));
    return new Map<string, SessionInfo>(
      [...found.values()].map((s: Session) => [
        s.id,
        {
          status: s.status,
          progress: s.progress?.text ?? null,
          progressAt: s.progress?.at ?? null,
          provider: names.get(s.provider) ?? s.provider,
          providerId: s.provider,
          model: s.model,
          workKey: s.workKey,
        },
      ]),
    );
  }, [found, providers]);
  const now = useNow();
  const board = useMemo(() => (view ? importBoard(view, sessions) : null), [view, sessions]);
  const [selected, setSelected] = useState<ImportCard | null>(null);
  const [resuming, setResuming] = useState(false);
  // The open card by id, so its sheet follows the card as it moves.
  const current = useMemo(() => {
    if (!selected || !board) return selected;
    const all = [...Object.values(board.stages).flat(), ...board.needsYou];
    return all.find((c) => c.id === selected.id) ?? selected;
  }, [selected, board]);

  const done = (what: string) => () => {
    toast.success(what);
    void queryClient.invalidateQueries({ queryKey: contextKeys.all });
  };
  const failed = (what: string) => (e: Error) => toast.error(what, { description: e.message });
  const stop = useMutation({
    mutationFn: () => client.context.stopImport(projectId, importId),
    onSuccess: done("Import stopped"),
    onError: failed("Couldn't stop the import"),
  });
  const resume = useMutation({
    mutationFn: (budget?: ContextImportBudget) =>
      client.context.resumeImport(projectId, importId, budget),
    onSuccess: () => {
      setResuming(false);
      done("Import resumed")();
    },
    onError: failed("Couldn't resume the import"),
  });
  const retry = useMutation({
    mutationFn: (topicId: string) => client.context.retryImportTopic(projectId, importId, topicId),
    onSuccess: done("Topic put back to work"),
    onError: failed("Couldn't retry the topic"),
  });
  const busy = stop.isPending || resume.isPending || retry.isPending;

  if (!project) return null;
  if (error)
    return (
      <EmptyState
        className="flex-1"
        icon={<Globe />}
        title="Import not found"
        action={
          <Button size="sm" variant="outline" asChild>
            <Link to="/projects/$projectId/context" params={{ projectId }}>
              Back to the context library
            </Link>
          </Button>
        }
      >
        {error.message}
      </EmptyState>
    );
  if (!view || !board) return <Skeleton className="m-6 h-72 rounded-xl" />;
  const actions = {
    projectId,
    retry: (topicId: string) => retry.mutate(topicId),
    resume: () => setResuming(true),
    busy,
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="import-view">
      <ImportHeader
        projectId={projectId}
        view={view}
        provider={
          providers.find((p) => p.id === view.import.provider)?.displayName ?? view.import.provider
        }
        working={board.working}
        needsYou={board.needsYou.length}
        busy={busy}
        onStop={() => stop.mutate()}
        onResume={() => setResuming(true)}
      />
      <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 scroll-thin">
        <ImportBoardView board={board} now={now} onOpen={setSelected} actions={actions} />
      </main>
      <ImportSheet
        imp={view.import}
        card={current}
        actions={actions}
        onClose={() => setSelected(null)}
      />
      <ResumeImportDialog
        key={view.import.updatedAt}
        open={resuming}
        view={view}
        busy={resume.isPending}
        error={resume.error?.message ?? null}
        onClose={() => {
          setResuming(false);
          resume.reset();
        }}
        onResume={(budget) => resume.mutate(budget)}
      />
    </div>
  );
}
