import type { StudioView } from "@codefactory/contracts";
import { useState } from "react";
import { AfterPaint } from "./after-paint";
import { FocusBar } from "./focus-bar";
import { ParityTab } from "./parity-tab";
import { TagsToCheck } from "./scope-checks";
import { StudioHeader } from "./studio-header";

/** What Gap analysis is, for someone seeing it the first time. */
export const GAP_ANALYSIS_LINE =
  "Does the new app do what the old one did? Old code compared with new code.";

/**
 * Gap analysis: the old app compared with the new, as the heat map. It was the Parity tab of
 * Current apps; the same map and steps, on a page of its own.
 */
export function GapAnalysisPage({ projectId, view }: { projectId: string; view: StudioView }) {
  const [tags, setTags] = useState(false);
  const old = view.doc.sources.some((s) => s.kind === "legacy");
  return (
    <>
      <StudioHeader projectId={projectId} view={view} page="parity" title="Gap analysis" />
      <p className="shrink-0 px-5 pb-1 text-xs text-muted-foreground">{GAP_ANALYSIS_LINE}</p>
      {old && (
        <FocusBar
          projectId={projectId}
          view={view}
          checking={tags}
          onCheck={() => setTags(!tags)}
        />
      )}
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        {!old ? (
          <p className="px-5 py-6 text-sm text-muted-foreground">
            Gap analysis compares an old app with the new one. Add the old app in Discovery, Current
            apps, and it starts once both are read.
          </p>
        ) : tags ? (
          <TagsToCheck projectId={projectId} view={view} onBack={() => setTags(false)} />
        ) : (
          <AfterPaint key="parity">
            <ParityTab projectId={projectId} view={view} />
          </AfterPaint>
        )}
      </div>
    </>
  );
}
