import type { ReactNode } from "react";
import { ResizeHandle } from "@/components/shell/resize-handle";
import { STUDIO_PANEL, useLayoutStore } from "@/stores/layout";

/**
 * Product Studio's right side panel (a source's form, a capability), with a splitter on its
 * left edge. Drag it to widen the panel, double-click to reset; the width is kept per browser.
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
