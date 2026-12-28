import type { StudioStart, StudioView } from "@codefactory/contracts";
import { ChevronDown, Compass, History, Trash2, Wrench } from "lucide-react";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";

const CHOICES: {
  key: StudioStart;
  label: string;
  /** The answer as the project's type, once given. */
  type: string;
  line: string;
  icon: typeof Compass;
}[] = [
  {
    key: "modernise",
    label: "Modernise an old app",
    type: "Modernising an old app",
    line: "People use an app today, and this repository is its new version. Studio reads both and lists what isn't carried over yet.",
    icon: History,
  },
  {
    key: "improve",
    label: "Improve this app",
    type: "Improving this app",
    line: "The app in this repository is the one people use. Studio reads its code and finds what's unfinished or missing.",
    icon: Wrench,
  },
  {
    key: "new",
    label: "Build something new",
    type: "New product",
    line: "Nothing exists yet. Studio starts from your target vision and plans the first version.",
    icon: Compass,
  },
];

/** The old app as given: its website, its code, or both. */
const liveApps = (view: StudioView) =>
  view.doc.sources.filter((s) => s.kind === "site" || s.kind === "legacy");

/**
 * The project's type, small in the page's title row, with what each choice means in its menu.
 * While an old app is added the project is a modernisation, so the others can't be chosen.
 */
export function ProjectType({ projectId, view }: { projectId: string; view: StudioView }) {
  const set = useStudioAction(projectId, (c, id, start: StudioStart) =>
    c.studio.setStart(id, start),
  );
  const remove = useStudioAction(projectId, (c, id, source: string) =>
    c.studio.removeSource(id, source),
  );
  const [removing, setRemoving] = useState<string | null>(null);
  const lives = liveApps(view);
  const live = lives.length > 0;
  const target = lives.find((s) => s.id === removing);
  const now = live ? "modernise" : (view.doc.start ?? "improve");
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" disabled={set.isPending} className="font-normal">
            <span className="text-muted-foreground">Project type:</span>
            {CHOICES.find((c) => c.key === now)?.type}
            <ChevronDown className="text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-80">
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
            Decides what Discovery asks for and what the gap analysis looks for first.
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={now}
            onValueChange={(v) => v !== now && set.mutate(v as StudioStart)}
          >
            {CHOICES.map((c) => (
              <DropdownMenuRadioItem
                key={c.key}
                value={c.key}
                disabled={live && c.key !== "modernise"}
                className="items-start"
              >
                <span className="space-y-0.5">
                  <span className="block text-xs font-medium">{c.type}</span>
                  <span className="block text-2xs leading-relaxed text-muted-foreground">
                    {c.line}
                  </span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {live && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-2xs font-normal text-muted-foreground">
                With an old app added, this is a modernisation.
              </DropdownMenuLabel>
              {lives.map((s) => (
                <DropdownMenuItem key={s.id} className="text-xs" onSelect={() => setRemoving(s.id)}>
                  <Trash2 />
                  {lives.length === 1
                    ? "Remove the old app…"
                    : s.kind === "site"
                      ? "Remove its website…"
                      : "Remove the old code…"}
                </DropdownMenuItem>
              ))}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={Boolean(target)} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {target?.kind === "legacy"
                ? "Remove the old app's code?"
                : "Remove the old app's website?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {target?.kind === "site"
                ? "What Studio read from it, and its checklist, are removed too."
                : "Studio no longer compares this project with it."}{" "}
              The app itself, your code and your decisions stay as they are.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => target && remove.mutate(target.id)}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** The studio's first question: what this project is. It decides what the first step asks for. */
export function StartQuestion({ projectId, view }: { projectId: string; view: StudioView }) {
  const set = useStudioAction(projectId, (c, id, start: StudioStart) =>
    c.studio.setStart(id, start),
  );
  return (
    <div className="mx-auto max-w-3xl space-y-4 px-5 py-10" data-testid="studio-start">
      <h3 className="text-center text-lg font-semibold tracking-tight">
        What are you doing with this project?
      </h3>
      <div className="grid gap-3 md:grid-cols-3">
        {CHOICES.map((c) => (
          <button
            key={c.key}
            type="button"
            disabled={set.isPending}
            onClick={() => set.mutate(c.key)}
            className={cn(
              "flex flex-col gap-2 rounded-xl border border-border bg-card p-5 text-left transition-colors hover:border-primary/60 hover:bg-accent/40",
              view.doc.start === c.key && "border-primary bg-primary/8",
            )}
          >
            <span className="mb-1 flex size-9 items-center justify-center rounded-lg bg-primary/12">
              <c.icon className="size-4.5 text-primary" />
            </span>
            <span className="text-sm font-semibold">{c.label}</span>
            <span className="text-xs leading-relaxed text-muted-foreground">{c.line}</span>
          </button>
        ))}
      </div>
      <p className="text-center text-xs text-muted-foreground">You can change this later.</p>
    </div>
  );
}
