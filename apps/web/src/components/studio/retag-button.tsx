import type { StudioView } from "@codefactory/contracts";
import { Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStudioCommand } from "@/lib/studio";

/**
 * Tag again, with the rules learned from the evals, every tag the person hasn't confirmed.
 * Confirmed tags stay; while it runs it says so, here and as the working dot on Discovery.
 */
export function RetagButton({
  projectId,
  view,
  size = "xs",
}: {
  projectId: string;
  view?: StudioView;
  size?: "xs" | "sm";
}) {
  const retag = useStudioCommand(projectId, (c, id) => c.studio.retagScopes(id), {
    success: "Tagging again with the new rules. Your confirmed tags stay as they are.",
  });
  const tagging = view?.doc.scopeTagging?.status === "tagging";
  return (
    <Button
      size={size}
      variant="outline"
      disabled={tagging || retag.isPending}
      title="Tags every feature you haven't confirmed again, with the rules learned from the evals. Confirmed tags stay; it runs in the background."
      onClick={retag.mutate}
      data-testid="studio-retag"
    >
      {tagging || retag.isPending ? <Loader2 className="animate-spin" /> : <RotateCcw />}
      {tagging ? "Tagging…" : "Tag again with the new rules"}
    </Button>
  );
}
