import type { StudioView } from "@codefactory/contracts";
import { Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { LegacyTab } from "./legacy-tab";
import { SiteChecklist } from "./site-checklist";
import { AddSource } from "./sources-page";

/** The two ways Studio knows the old app: what people see on its website, and its code. */
type Part = "site" | "code";

const PART: Record<Part, { label: string; add: string; title: string; why: string }> = {
  site: {
    label: "Website",
    add: "Add its website",
    title: "Where is the old app's website?",
    why: "Studio lists what people can do there and checks each against the new app. The code you added stays.",
  },
  code: {
    label: "Old code",
    add: "Add the old code",
    title: "Where is the old app's code?",
    why: "Studio reads the rules, values and calls to other systems a website doesn't show, and compares them with the new app. The website and its checklist stay.",
  },
};

/**
 * The old app in What exists: its website's checklist, its code, or both. With one of them added,
 * a button adds the other; with both, a switch moves between them.
 */
export function LiveApp({ projectId, view }: { projectId: string; view: StudioView }) {
  const has: Record<Part, boolean> = {
    site: Boolean(view.doc.currentApp) || view.doc.sources.some((s) => s.kind === "site"),
    code: view.doc.sources.some((s) => s.kind === "legacy"),
  };
  const [picked, setPicked] = useState<Part | null>(null);
  const [adding, setAdding] = useState(false);
  // Neither yet: the first question asks for either.
  if (!has.site && !has.code) return <LegacyTab projectId={projectId} view={view} />;
  const both = has.site && has.code;
  const other: Part = has.site ? "code" : "site";
  const open: Part = both ? (picked ?? "site") : has.site ? "site" : "code";
  // With the old code read, the website isn't asked for again; it can still be added in Sources.
  const askOther = both || other === "code";
  return (
    <>
      {askOther && (
        <div
          className="flex flex-wrap items-center gap-2 px-5 pt-3"
          data-testid="studio-live-parts"
        >
          {both ? (
            <fieldset
              className="m-0 flex gap-0.5 rounded-md border border-input p-0.5"
              aria-label="Old app"
            >
              {(["site", "code"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={open === p}
                  onClick={() => setPicked(p)}
                  className={cn(
                    "h-6 rounded-[4px] px-2 text-xs text-muted-foreground hover:text-foreground pointer-coarse:h-9",
                    open === p && "bg-accent font-medium text-foreground",
                  )}
                >
                  {PART[p].label}
                </button>
              ))}
            </fieldset>
          ) : (
            !adding && (
              <>
                <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
                  <Plus /> {PART[other].add}
                </Button>
                <p className="text-2xs text-muted-foreground">
                  Have the old code too? It shows the rules behind the screens.
                </p>
              </>
            )
          )}
        </div>
      )}
      {adding && !both && (
        <section
          className="mx-5 mt-1 rounded-lg border border-border bg-card"
          data-testid="studio-add-live-part"
        >
          <div className="space-y-1 px-5 pt-3">
            <h3 className="text-sm font-medium">{PART[other].title}</h3>
            <p className="max-w-4xl text-xs leading-relaxed text-muted-foreground">
              {PART[other].why}
            </p>
          </div>
          <AddSource
            projectId={projectId}
            start="legacy"
            part={other}
            onDone={() => setAdding(false)}
            onAdded={() => setPicked(other)}
          />
        </section>
      )}
      {open === "site" ? (
        <SiteChecklist projectId={projectId} view={view} />
      ) : (
        <LegacyTab projectId={projectId} view={view} />
      )}
    </>
  );
}
