import { FACTORY_HOLD_LABEL, type FactoryHeldIssue } from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Lightbulb, PauseCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useClient } from "@/lib/api";
import { factoryKeys } from "@/lib/factory";
import { ago } from "@/lib/format";

/** Why an issue is held, in words: the recorded reason, or the label it carries. */
export function heldReason(h: FactoryHeldIssue): string {
  return h.reason ?? `The ${FACTORY_HOLD_LABEL} label is on the issue`;
}

const WHO: Record<NonNullable<FactoryHeldIssue["by"]>, string> = {
  pm: "the Assistant",
  user: "you",
  scout: "the scout",
};

/** Accept one of the scout's proposals: its hold comes off and the factory takes it in. */
function AcceptProposal({ projectId, issue }: { projectId: string; issue: number }) {
  const client = useClient();
  const queryClient = useQueryClient();
  const accept = useMutation({
    mutationFn: () => client.factory.releaseHeld(projectId, issue),
    onSuccess: (s) => {
      queryClient.setQueryData(factoryKeys.status(projectId), s);
      toast.success(`Accepted #${issue}`, {
        description: "The factory takes it in on its next check.",
      });
    },
    onError: (e) => toast.error(`Couldn't accept #${issue}`, { description: e.message }),
  });
  return (
    <Button
      size="xs"
      variant="outline"
      disabled={accept.isPending}
      onClick={() => accept.mutate()}
      title="Build it: the hold comes off and the factory takes the issue in. To decline, close the issue on GitHub."
    >
      Accept
    </Button>
  );
}

/**
 * Issues held out of the factory loop (§10.1, Held work), under Intake: each shows "Held", its
 * issue and why. The loop skips them (not taken in, or parked in the queue) until the hold label
 * comes off; each links to its issue on GitHub. The scout's proposals ("Non-material changes
 * only") show as proposals, with Accept; closing the issue declines one.
 */
export function HeldIssues({ held, projectId }: { held: FactoryHeldIssue[]; projectId: string }) {
  if (held.length === 0) return null;
  return (
    <div className="flex flex-col gap-1" data-testid="factory-held">
      {held.map((h) => {
        const who = h.by ? WHO[h.by] : null;
        const since = h.since ? ` ${ago(h.since)}` : "";
        const proposal = h.by === "scout";
        const Icon = proposal ? Lightbulb : PauseCircle;
        return (
          <div
            key={h.issue.number}
            className="rounded-md border border-dashed border-border px-2 py-1.5 transition-colors hover:bg-accent/60"
            data-testid={proposal ? "factory-proposal" : "factory-held-issue"}
          >
            <a
              href={h.issue.url}
              target="_blank"
              rel="noreferrer"
              className="block"
              title={`${proposal ? "Proposed" : "Held"}${who ? ` by ${who}${since}` : ""}: ${heldReason(h)}. The factory skips it until the ${FACTORY_HOLD_LABEL} label comes off.`}
            >
              <span className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                <Icon className="size-3 shrink-0" aria-hidden />
                <span className="font-medium">{proposal ? "Proposal" : "Held"}</span>
                <span className="font-mono">#{h.issue.number}</span>
              </span>
              <span className="mt-1 line-clamp-2 text-[12px] leading-snug font-medium">
                {h.issue.title}
              </span>
              <span className="mt-0.5 line-clamp-2 text-[10px] text-muted-foreground">
                {heldReason(h)}
              </span>
            </a>
            {proposal && (
              <div className="mt-1 flex justify-end">
                <AcceptProposal projectId={projectId} issue={h.issue.number} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
