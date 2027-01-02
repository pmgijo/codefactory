import type { StudioLegacyFeature } from "@codefactory/contracts";
import { Ban, Sparkles, Undo2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useStudioAction } from "@/lib/studio";

/**
 * The two calls a person makes about parity. An old feature can be "Not applicable": left behind
 * on purpose, with an optional reason, so it is no gap and its rules never become work. A new
 * capability can be "New in this app": the old app has nothing like it by design, so it is no
 * parity gap either. Both can be taken back.
 */

export function useFeatureDecision(projectId: string) {
  return useStudioAction(
    projectId,
    (c, id, req: { featureId: string; notApplicable: boolean; reason?: string }) =>
      c.studio.updateLegacyFeature(id, req.featureId, {
        treatment: req.notApplicable ? "retire" : null,
        reason: req.notApplicable ? req.reason || null : null,
      }),
  );
}

export function useMarkNew(projectId: string) {
  return useStudioAction(projectId, (c, id, req: { capabilityId: string; newInApp: boolean }) =>
    c.studio.markNew(id, { capabilityIds: [req.capabilityId], newInApp: req.newInApp }),
  );
}

/** Mark an old feature not applicable (with an optional reason), or take it back. */
export function NotApplicable({
  projectId,
  feature,
}: {
  projectId: string;
  feature: Pick<StudioLegacyFeature, "id" | "name" | "treatment" | "retireReason">;
}) {
  const set = useFeatureDecision(projectId);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  if (feature.treatment === "retire")
    return (
      <span className="inline-flex items-center gap-1.5 text-2xs">
        <span className="text-muted-foreground">
          Not applicable{feature.retireReason ? `: ${feature.retireReason}` : ""}
        </span>
        <Button
          size="xs"
          variant="ghost"
          disabled={set.isPending}
          onClick={() => set.mutate({ featureId: feature.id, notApplicable: false })}
        >
          <Undo2 /> Undo
        </Button>
      </span>
    );
  if (asking)
    return (
      <form
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          set.mutate({ featureId: feature.id, notApplicable: true, reason: reason.trim() });
          setAsking(false);
        }}
      >
        <Input
          autoFocus
          aria-label={`Why ${feature.name} is not applicable`}
          placeholder="Why, in a line (optional)"
          value={reason}
          maxLength={300}
          onChange={(e) => setReason(e.target.value)}
          className="h-6 w-56 text-2xs"
        />
        <Button size="xs" type="submit" disabled={set.isPending}>
          Mark not applicable
        </Button>
        <Button size="xs" variant="ghost" type="button" onClick={() => setAsking(false)}>
          Cancel
        </Button>
      </form>
    );
  return (
    <Button
      size="xs"
      variant="ghost"
      className="text-muted-foreground"
      title="The new app won't carry it over on purpose: it is no gap, and its rules never become work"
      onClick={() => setAsking(true)}
    >
      <Ban /> Not applicable
    </Button>
  );
}

/** Say a capability is new in this app, or take it back; `suggest` words it as a question. */
export function NewInApp({
  projectId,
  capabilityId,
  newInApp,
  suggest,
}: {
  projectId: string;
  capabilityId: string;
  newInApp: boolean;
  suggest?: boolean;
}) {
  const set = useMarkNew(projectId);
  if (newInApp)
    return (
      <span className="inline-flex items-center gap-1.5 text-2xs">
        <span className="inline-flex items-center gap-1 text-violet-400">
          <Sparkles className="size-3" /> New in this app
        </span>
        <Button
          size="xs"
          variant="ghost"
          disabled={set.isPending}
          onClick={() => set.mutate({ capabilityId, newInApp: false })}
        >
          <Undo2 /> Undo
        </Button>
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1.5 text-2xs">
      {suggest && <span className="text-muted-foreground">No old feature matched. Looks new:</span>}
      <Button
        size="xs"
        variant="outline"
        disabled={set.isPending}
        title="The old app has nothing like it by design, so it is no parity gap"
        onClick={() => set.mutate({ capabilityId, newInApp: true })}
      >
        <Sparkles /> {suggest ? "Confirm it's new" : "New in this app"}
      </Button>
    </span>
  );
}
