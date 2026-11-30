import {
  assumptionsOf,
  type FactoryItem,
  interviewCounts,
  interviewLine,
  isMechanical,
  MECHANICAL_LABEL,
} from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MessageCircleQuestion, Wrench } from "lucide-react";
import { toast } from "sonner";
import { SectionLabel } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useClient } from "@/lib/api";
import { factoryKeys } from "@/lib/factory";

/**
 * Clarify on the item page (§10.1): the interview in a line with a link to its form, the
 * assumptions the work was built on, and the mechanical mark with its switch before work starts.
 */

/** The item's interview: where it stands, its assumptions, and the way to the form. */
export function ClarifyCard({ item, projectId }: { item: FactoryItem; projectId: string }) {
  const iv = item.interview;
  if (!iv) return null;
  const counts = interviewCounts(iv);
  const held = iv.state === "open";
  const assumed = assumptionsOf(iv);
  return (
    <section data-testid="clarify-card">
      <SectionLabel className="mb-2">Clarify · {interviewLine(counts, held)}</SectionLabel>
      <div className="space-y-2 rounded-xl border border-border bg-card p-4 text-[13px]">
        {held ? (
          <p>The analyst's questions wait for answers before the work goes on.</p>
        ) : counts.total === 0 ? (
          <p>The analyst settled every topic of the checklist without asking.</p>
        ) : (
          <p>Every question was answered{counts.assumed > 0 ? " or assumed" : ""}.</p>
        )}
        {assumed.length > 0 && (
          <ul className="space-y-1 text-2xs" data-testid="clarify-assumptions">
            {assumed.map((q) => (
              <li key={q.id}>
                <span className="font-medium">{q.text}</span> Assumed: {q.answer?.text}
                {q.answer?.flagged && <span className="text-status-waiting"> · flagged</span>}
              </li>
            ))}
          </ul>
        )}
        <Button size="sm" variant={held ? "default" : "outline"} asChild>
          <Link
            to="/projects/$projectId/factory/$itemId/interview"
            params={{ projectId, itemId: item.id }}
          >
            <MessageCircleQuestion />
            {held
              ? "Answer the questions"
              : assumed.length > 0
                ? "Answer now"
                : "Open the interview"}
          </Link>
        </Button>
      </div>
    </section>
  );
}

/** The mechanical mark: who marked it, or a switch to mark it before its work starts. */
export function MechanicalMark({ item, projectId }: { item: FactoryItem; projectId: string }) {
  const client = useClient();
  const queryClient = useQueryClient();
  const set = useMutation({
    mutationFn: (mechanical: boolean) =>
      client.factory.setMechanical(projectId, item.id, { mechanical }),
    onSuccess: (_item, on) => {
      toast.success(on ? "Marked mechanical: it skips Clarify" : "Mechanical mark taken off");
      void queryClient.invalidateQueries({ queryKey: factoryKeys.all });
    },
    onError: (e: Error) => toast.error("Couldn't change the mark", { description: e.message }),
  });
  if (item.type !== "feature") return null;
  const on = isMechanical(item);
  const changeable = item.stage === "candidate" || item.stage === "backlog";
  const mark = item.mechanical;
  if (!changeable && !mark) return null;
  const by =
    mark?.by === "label"
      ? `the ${MECHANICAL_LABEL} label`
      : mark?.login
        ? `@${mark.login}`
        : "a person";
  return (
    <div className="space-y-1 text-xs" data-testid="mechanical-mark">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <Wrench className="size-3.5" /> Mechanical
        </span>
        {changeable ? (
          <Switch
            checked={on}
            disabled={set.isPending}
            onCheckedChange={(v) => set.mutate(v)}
            aria-label="Mechanical: skip Clarify"
          />
        ) : (
          <span>{on ? "Yes" : "Handed back"}</span>
        )}
      </div>
      <p className="text-3xs text-muted-foreground">
        {mark?.clearedAt
          ? `Marked by ${by}; the analyst handed it back: ${mark.clearedReason ?? ""}`
          : on
            ? `Marked by ${by}: no interview. Gates, review and merge checks still run.`
            : "Nothing to ask or plan (a rename, a bump, a move)? Mark it to skip Clarify."}
      </p>
    </div>
  );
}
