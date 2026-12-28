import type { StudioView } from "@codefactory/contracts";
import { FactoryOff } from "./factory-off";
import { StudioGuide } from "./studio-guide";
import { StudioHeader } from "./studio-header";
import { StudioStorage } from "./studio-storage";
import { usageText } from "./synth-bits";

/**
 * Product Studio's settings: who runs it, what it has cost, what it stores and where its work goes.
 */
export function StudioSettings({ projectId, view }: { projectId: string; view: StudioView }) {
  const { handoff } = view;
  return (
    <>
      <StudioHeader projectId={projectId} view={view} page="settings" title="Studio settings" />
      <StudioGuide projectId={projectId} view={view} page="settings" />
      <div className="w-full max-w-3xl space-y-6 px-5 py-4" data-testid="studio-settings">
        <section className="space-y-1.5">
          <h2 className="text-xs font-medium">Agents</h2>
          <p className="text-xs text-muted-foreground">
            Drafting the vision, reading sources, finding and debating gaps, and brainstorms are run
            by the utility model, the agent chosen in Settings, Agents. Nothing is written to your
            repository.
          </p>
        </section>
        <section className="space-y-1.5" data-testid="studio-usage">
          <h2 className="text-xs font-medium">Usage</h2>
          <dl className="grid grid-cols-2 gap-6 text-xs">
            <div>
              <dt className="text-2xs text-muted-foreground">This month</dt>
              <dd className="mt-0.5 font-medium tabular-nums">{usageText(view.usage.month)}</dd>
            </div>
            <div>
              <dt className="text-2xs text-muted-foreground">All time on this project</dt>
              <dd className="mt-0.5 font-medium tabular-nums">{usageText(view.usage.total)}</dd>
            </div>
          </dl>
          <p className="text-2xs text-muted-foreground">
            Each run's cost is on the Gap analysis page. CodeFactory's Usage page counts Studio as
            its own line, Product Studio.
          </p>
        </section>
        <StudioStorage projectId={projectId} view={view} />
        <section className="space-y-1.5">
          <h2 className="text-xs font-medium">Hand-off to the factory</h2>
          <p className="text-xs text-muted-foreground">
            Each accepted story you send goes straight into the factory's queue with its acceptance
            criteria. The factory builds and checks it as usual, and the story follows its pull
            request until it merges.
          </p>
          {handoff.reason && <p className="text-xs text-status-waiting">{handoff.reason}</p>}
          <FactoryOff projectId={projectId} note={handoff.note} />
        </section>
      </div>
    </>
  );
}
