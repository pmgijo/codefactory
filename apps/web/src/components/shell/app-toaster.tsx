import { Toaster } from "@/components/ui/sonner";
import { toasterOffsets } from "@/lib/toast-placement";
import { useUiStore } from "@/stores/ui";

/**
 * The app's toasts: bottom-right, at most three on screen (bursts of updates are grouped into
 * one before that). Where they would cover the composer (always on phones, where they are full
 * width), they sit just above it instead.
 */
export function AppToaster() {
  const composer = useUiStore((s) => s.composerBounds);
  return (
    <Toaster position="bottom-right" visibleToasts={3} {...toasterOffsets(composer, "right")} />
  );
}
