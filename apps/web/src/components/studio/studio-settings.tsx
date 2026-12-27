import type { StudioView } from "@codefactory/contracts";
import { PRODUCT_STUDIO_ENV } from "@codefactory/contracts";
import { StudioGuide } from "./studio-guide";
import { StudioHeader } from "./studio-header";

/**
 * Product Studio's settings: how it's switched on and where its work goes. It has no switches of
 * its own yet; the server's environment variable turns the whole studio on or off.
 */
export function StudioSettings({ projectId, view }: { projectId: string; view: StudioView }) {
  const { handoff } = view;
  return (
    <>
      <StudioHeader title="Settings" />
      <StudioGuide projectId={projectId} view={view} page="settings" />
      <div className="mx-auto w-full max-w-2xl space-y-6 px-6 py-6" data-testid="studio-settings">
        <section className="space-y-1.5">
          <h2 className="text-[13px] font-medium">Switch</h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Product Studio is on because the server runs with{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-2xs">
              {PRODUCT_STUDIO_ENV}=1
            </code>
            . Start the server without it and Code Factory looks and works as it does without the
            studio: the tab and these pages go away, and what you made here stays saved.
          </p>
        </section>
        <section className="space-y-1.5">
          <h2 className="text-[13px] font-medium">Drafting and scans</h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            The vision draft and the scans are written by the utility model, the agent chosen in
            Settings, Agents. Nothing is written to your repository.
          </p>
        </section>
        <section className="space-y-1.5">
          <h2 className="text-[13px] font-medium">Hand-off to the factory</h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Each accepted story you hand over becomes a GitHub issue labelled for the factory, with
            its acceptance criteria as a checklist. The factory builds it as usual, and the story
            follows its pull request until it merges.
          </p>
          {handoff.reason && <p className="text-xs text-status-waiting">{handoff.reason}</p>}
          {handoff.note && <p className="text-xs text-status-waiting">{handoff.note}</p>}
        </section>
      </div>
    </>
  );
}
