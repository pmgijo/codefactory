import type { FactoryLesson, LessonGateResponse } from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useClient } from "@/lib/api";
import { factoryKeys } from "@/lib/factory";

/**
 * "Lessons into gates" on one lesson: the gate a person made of it, or "Make it a gate", which
 * writes a check into `.codefactory/project.json` with the command shown (the reviewer's proposal,
 * which the person can edit). Nothing is committed: the file is the person's to commit, and
 * removing the check from it undoes the gate.
 */
export function LessonGateControl({
  projectId,
  lesson,
}: {
  projectId: string;
  lesson: FactoryLesson;
}) {
  const [open, setOpen] = useState(false);
  const [command, setCommand] = useState(lesson.check?.command ?? "");
  const gate = useGateLesson(projectId, () => setOpen(false));
  if (lesson.gate) {
    return (
      <span className="block text-3xs text-status-done" data-testid="factory-lesson-gate">
        Gate: <code className="font-mono">{lesson.gate.command}</code>
      </span>
    );
  }
  if (!open) {
    return (
      <span className="block text-3xs text-muted-foreground/80">
        {lesson.check && (
          <>
            Proposed check: <code className="font-mono">{lesson.check.command}</code> ·{" "}
          </>
        )}
        <button
          type="button"
          className="inline-flex items-center gap-1 hover:text-foreground hover:underline"
          onClick={() => setOpen(true)}
          data-testid="factory-lesson-make-gate"
        >
          <ShieldCheck className="size-3" aria-hidden />
          Make it a gate
        </button>
      </span>
    );
  }
  const trimmed = command.trim();
  return (
    <form
      className="mt-1 flex items-center gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (trimmed)
          gate.mutate({ lessonId: lesson.id, command: trimmed, name: lesson.check?.name });
      }}
    >
      <Input
        value={command}
        onChange={(e) => setCommand(e.target.value)}
        placeholder="Command that fails when the lesson is broken"
        aria-label="Check command"
        className="h-6 flex-1 font-mono text-3xs"
        autoFocus
      />
      <Button type="submit" size="xs" disabled={!trimmed || gate.isPending}>
        Add check
      </Button>
      <Button type="button" variant="ghost" size="xs" onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </form>
  );
}

/** Write the check; the panel refreshes with the lesson's gate. */
function useGateLesson(projectId: string, done: () => void) {
  const client = useClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { lessonId: string; command: string; name?: string | undefined }) =>
      client.factory.gateLesson(projectId, v.lessonId, {
        command: v.command,
        ...(v.name ? { name: v.name } : {}),
      }),
    onSuccess: (res: LessonGateResponse) => {
      done();
      if (!res.lesson.gate) {
        toast.error("The check wasn't added", { description: res.skipped[0]?.reason });
      } else {
        toast.success(res.added.length > 0 ? "Check added" : "Already one of the checks", {
          description: `Written to ${res.file}. Commit the file to keep it; remove the check to undo.`,
        });
      }
      void queryClient.invalidateQueries({ queryKey: factoryKeys.status(projectId) });
    },
    onError: (e: Error) => toast.error("Couldn't make it a gate", { description: e.message }),
  });
}
