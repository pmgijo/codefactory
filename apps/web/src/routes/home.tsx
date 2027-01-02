import { Bot } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ChiefDock, SECTION_TITLE } from "@/components/home/chief-dock";
import { FinishSetup } from "@/components/home/finish-setup";
import { GetStarted } from "@/components/home/get-started";
import { HomeProjects } from "@/components/home/home-projects";
import { LowDisk } from "@/components/home/low-disk";
import { NeedsYou } from "@/components/home/needs-you";
import { ProjectOverviews } from "@/components/home/project-overview";
import { ServerConnecting, ServerOffline } from "@/components/home/server-offline";
import { UpNextJira } from "@/components/home/up-next-jira";
import { useWorkingSessions, WorkingNow } from "@/components/home/working-now";
import { MobileNavButton } from "@/components/shell/mobile-nav";
import { ResizeHandle } from "@/components/shell/resize-handle";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useSetupProgress } from "@/lib/first-run";
import { useSnapshotData } from "@/lib/queries";
import { useServerReach } from "@/lib/server-reach";
import { cn } from "@/lib/utils";
import { useViewport } from "@/lib/viewport";
import { HOME_CHIEF_SHARE, useLayoutStore } from "@/stores/layout";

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
 * Home (§13): where every project stands, what needs you, what is working and your projects, with Chief always docked beside
 * it.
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
  // Where there is no room beside the page, Chief opens over it, and starts closed; beside it,
  // Chief is always docked.
  const [sheetOpen, setSheetOpen] = useState(false);
  const sheet = viewport.sheetPanels;
  const docked = !sheet;
  // The divider between the page and Chief: dragged, it sets Chief's share of the row.
  const row = useRef<HTMLDivElement>(null);
  const share = useLayoutStore((s) => s.homeChiefShare);
  const setShare = useLayoutStore((s) => s.setHomeChiefShare);
  // The row's width, kept current so a drag starts from Chief's width as it is on screen.
  const [rowWidth, setRowWidth] = useState(0);
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setRowWidth(el.clientWidth));
    observer.observe(el);
    setRowWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="home">
      {/*
        With the tab strip on screen, its Home tab already names the page: the header is only
        for the menu button and Chief's button where Chief opens over the page.
      */}
      {sheet && (
        <header className="flex h-11 shrink-0 items-center gap-2.5 border-b border-border px-4 sm:px-5">
          <MobileNavButton />
          <h1 className="text-[14px] font-medium">Home</h1>
          <div className="ml-auto flex items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              aria-pressed={sheetOpen}
              className={cn(sheetOpen && "bg-accent")}
              onClick={() => setSheetOpen((v) => !v)}
            >
              <Bot /> Chief
            </Button>
          </div>
        </header>
      )}
      {!sheet && <h1 className="sr-only">Home</h1>}
      <div ref={row} className="flex min-h-0 flex-1">
        <div className="min-h-0 min-w-0 flex-1 basis-0 overflow-y-auto scroll-thin">
          <div className="mx-auto w-full max-w-3xl space-y-5 px-4 pt-3 pb-6 sm:px-6">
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
                <LowDisk />
                {progress.projects > 0 && <ProjectOverviews />}
                <NeedsYou />
                <WorkingNow sessions={working} />
                <UpNextJira />
                {progress.projects > 0 ? <HomeProjects /> : <GetStarted progress={progress} />}
              </>
            )}
          </div>
        </div>
        {/* Chief beside the page; drag the divider to share the row differently. */}
        {docked && (
          <>
            <ResizeHandle
              value={share * rowWidth}
              direction={-1}
              onResize={(px) => rowWidth > 0 && setShare(px / rowWidth)}
              onReset={() => setShare(HOME_CHIEF_SHARE.default)}
              label="Resize Chief"
            />
            <ChiefDock share={share} />
          </>
        )}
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
