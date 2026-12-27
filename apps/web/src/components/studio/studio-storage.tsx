import type { StudioView } from "@codefactory/contracts";
import { useState } from "react";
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
import { studioWorking, useStudioAction } from "@/lib/studio";

const size = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const WHAT = {
  code: {
    title: "Clear the current-state map?",
    lines: [
      "Deleted: the map of what the code does, each unit's profile, and the evidence taken from the code.",
      "Kept: your sources, the backlog, decisions, runs, and every file in your repository.",
      "Map existing code again whenever you like; it reads the code from scratch.",
    ],
    button: "Clear current-state map",
  },
  all: {
    title: "Clear all of Product Studio's data for this project?",
    lines: [
      "Deleted: sources and their saved text, evidence, the backlog and its decisions, synthesis runs and debates, signals, brainstorms, and the current-state map.",
      "Kept: files in your repository, such as the vision file and the legacy inventory, and the usage already counted.",
      "This can't be undone.",
    ],
    button: "Clear all Studio data",
  },
} as const;

/**
 * How much Studio keeps for this project, and the ways to clear it. Studio keeps short summaries
 * and file references, never copies of the code; removing the project deletes all of it too.
 */
export function StudioStorage({ projectId, view }: { projectId: string; view: StudioView }) {
  const [asking, setAsking] = useState<"all" | "code" | null>(null);
  const clear = useStudioAction(
    projectId,
    (c, id, what: "all" | "code") => c.studio.clearStudio(id, what),
    {
      success: "Cleared",
    },
  );
  const { record, work, sources } = view.storage;
  const busy = studioWorking(view) || clear.isPending;
  const ask = asking ? WHAT[asking] : null;
  return (
    <section className="space-y-1.5" data-testid="studio-storage">
      <h2 className="text-2xs font-medium tracking-wide text-muted-foreground uppercase">
        Storage
      </h2>
      <dl className="grid grid-cols-3 gap-3 text-xs">
        {(
          [
            ["Map and decisions", record],
            ["Runs, evidence, current state", work],
            ["Sources' saved text", sources],
          ] as const
        ).map(([label, bytes]) => (
          <div key={label} className="rounded-md border border-border px-3 py-2">
            <dt className="text-2xs text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 font-medium tabular-nums">{size(bytes)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-2xs text-muted-foreground">
        Total {size(record + work + sources)} in Code Factory's data folder on this machine. Studio
        keeps summaries and file references, never copies of your code, and only the latest five
        runs keep their full debate. Removing the project deletes all of it.
      </p>
      <div className="flex gap-2 pt-1">
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !view.doc.codebase}
          onClick={() => setAsking("code")}
        >
          Clear current-state map
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking("all")}>
          Clear all Studio data
        </Button>
      </div>
      {busy && !clear.isPending && (
        <p className="text-2xs text-muted-foreground">
          Studio is working; clearing waits until it finishes.
        </p>
      )}
      <AlertDialog open={ask !== null} onOpenChange={(open) => !open && setAsking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ask?.title}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-1.5">
                {ask?.lines.map((l) => (
                  <p key={l}>{l}</p>
                ))}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (asking) clear.mutate(asking);
                setAsking(null);
              }}
            >
              {ask?.button}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
