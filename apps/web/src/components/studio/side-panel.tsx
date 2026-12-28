import type { ReactNode } from "react";
import { ResizeHandle } from "@/components/shell/resize-handle";
import { useViewport } from "@/lib/viewport";
import { STUDIO_PANEL, useLayoutStore } from "@/stores/layout";

/**
 * Product Studio's right side panel (a source's form, a capability), with a splitter on its
 * left edge. Drag it to widen the panel, double-click to reset; the width is kept per browser. On a phone
 * it covers the page.
 */
export function StudioSidePanel({
  label,
  testId,
  children,
}: {
  label: string;
  testId: string;
  children: ReactNode;
}) {
  const width = useLayoutStore((s) => s.studioPanelWidth);
  const setWidth = useLayoutStore((s) => s.setStudioPanelWidth);
  const { phone } = useViewport();
  // On a phone there's no room beside the page: the panel covers it.
  if (phone)
    return (
      <aside
        id={testId}
        aria-label={label}
        className="fixed inset-0 z-40 flex flex-col bg-panel pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
        data-testid={testId}
      >
        {children}
      </aside>
    );
  return (
    <>
      <ResizeHandle
        value={width}
        direction={-1}
        onResize={setWidth}
        onReset={() => setWidth(STUDIO_PANEL.default)}
        label="Resize panel"
        keyboard={{ min: STUDIO_PANEL.min, max: STUDIO_PANEL.max, step: 24, controls: testId }}
      />
      <aside
        id={testId}
        aria-label={label}
        style={{ width }}
        className="flex max-w-[80%] shrink-0 flex-col bg-panel"
        data-testid={testId}
      >
        {children}
      </aside>
    </>
  );
}
