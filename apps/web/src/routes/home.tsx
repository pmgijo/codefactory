import { Bot } from "lucide-react";
import { useState } from "react";
import { ChiefDock, SECTION_TITLE } from "@/components/home/chief-dock";
import { FinishSetup } from "@/components/home/finish-setup";
import { GetStarted } from "@/components/home/get-started";
import { HomeProjects } from "@/components/home/home-projects";
import { NeedsYou } from "@/components/home/needs-you";
import { ServerConnecting, ServerOffline } from "@/components/home/server-offline";
import { useWorkingSessions, WorkingNow } from "@/components/home/working-now";
import { MobileNavButton } from "@/components/shell/mobile-nav";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useSetupProgress } from "@/lib/first-run";
import { useSnapshotData } from "@/lib/queries";
import { useServerReach } from "@/lib/server-reach";
import { cn } from "@/lib/utils";
import { useViewport } from "@/lib/viewport";
import { useComposerStore } from "@/stores/composer";
import { useLayoutStore } from "@/stores/layout";

/** Suggestions that fill the composer; shared by the Assistant's empty state. */
export function SuggestionGrid({
  draftKey,
  items,
}: {
  draftKey: string;
  items: { icon: typeof Bot; text: string }[];
}) {
  const setText = useComposerStore((s) => s.setText);
  const focus = useComposerStore((s) => s.focus);
  return (
    <div className="relative mt-8 grid w-full max-w-2xl grid-cols-2 gap-2">
      {items.map((s) => (
        <button
          key={s.text}
          type="button"
          onClick={() => {
            setText(draftKey, s.text);
            focus();
          }}
          className="flex items-center gap-3 rounded-xl border border-border bg-card/60 px-3.5 py-3 text-left text-[13px] text-muted-foreground transition-colors hover:border-primary/30 hover:bg-card hover:text-foreground"
        >
          <s.icon className="size-4 shrink-0 text-primary/80" />
          {s.text}
        </button>
      ))}
    </div>
  );
}

/** The sentence under the title: what is going on, in numbers. */
function Summary({ working, waiting }: { working: number; waiting: number }) {
  const parts = [
    `${working} ${working === 1 ? "agent" : "agents"} working`,
    waiting > 0
      ? `${waiting} ${waiting === 1 ? "thing needs" : "things need"} you`
      : "nothing needs you",
  ];
  return <p className="mt-1 text-[13px] text-muted-foreground">{parts.join(" · ")}</p>;
}

/**
 * Home (§13): what needs you, what is working and your projects, with Chief docked beside it.
 * Spend is on Usage, in the sidebar. On touch screens and narrow tablets Chief is a page of its
 * own rather than a dock. Without the server it says so and how to start it, never zeros; with
 * no projects, a Get started checklist stands in for the project list.
 */
export function HomePage() {
  const working = useWorkingSessions();
  const waiting = useSnapshotData((s) => s.inbox.filter((i) => i.status === "open").length, 0);
  const reach = useServerReach();
  const progress = useSetupProgress(reach === "online");
  // Known data stays on screen through a short reconnect; zeros are never shown as if known.
  const known = progress.loaded && reach !== "offline";
  const viewport = useViewport();
  const dockOpen = useLayoutStore((s) => s.chiefOpen);
  const toggleDock = useLayoutStore((s) => s.toggleChief);
  // Where there is no room beside the page, Chief opens over it, and starts closed.
  const [sheetOpen, setSheetOpen] = useState(false);
  const sheet = viewport.sheetPanels;
  const chiefOpen = sheet ? sheetOpen : dockOpen;
  const toggleChief = (open?: boolean) =>
    sheet ? setSheetOpen(open ?? !sheetOpen) : toggleDock(open);
  const docked = chiefOpen && !sheet;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="home">
      <header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border px-4 sm:px-5">
        <MobileNavButton />
        <h1 className="text-[14px] font-medium">Home</h1>
        <div className="ml-auto flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            aria-pressed={chiefOpen}
            className={cn(chiefOpen && "bg-accent")}
            onClick={() => toggleChief()}
          >
            <Bot /> Chief
          </Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="min-h-0 min-w-0 flex-1 basis-0 overflow-y-auto scroll-thin">
          <div className="mx-auto w-full max-w-3xl space-y-9 px-4 py-6 sm:px-6">
            <div>
              <h2 className={SECTION_TITLE}>What's going on</h2>
              {known ? (
                <>
                  <Summary working={working.length} waiting={waiting} />
                  {progress.projects > 0 && <FinishSetup progress={progress} />}
                </>
              ) : (
                reach !== "offline" && <ServerConnecting className="mt-1" />
              )}
            </div>
            {reach === "offline" && <ServerOffline />}
            {known && (
              <>
                <NeedsYou />
                <WorkingNow sessions={working} />
                {progress.projects > 0 ? <HomeProjects /> : <GetStarted progress={progress} />}
              </>
            )}
          </div>
        </div>
        {/* Chief and the page share the row equally, so the two titles line up. */}
        {docked && <ChiefDock half onHide={() => toggleChief(false)} />}
      </div>
      {sheet && (
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetContent
            side="right"
            showCloseButton={false}
            className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md"
          >
            <SheetTitle className="sr-only">Chief</SheetTitle>
            <SheetDescription className="sr-only">
              Chat with Chief about every project
            </SheetDescription>
            <ChiefDock onHide={() => setSheetOpen(false)} wide />
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
