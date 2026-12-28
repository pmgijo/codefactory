import type { StudioArea, StudioView, UpdateStudioAreaRequest } from "@codefactory/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useStudioAction } from "@/lib/studio";

/** Change what an area is called, and which folders of each side it covers. */
export function AreaEditDialog({
  projectId,
  view,
  area,
  onClose,
}: {
  projectId: string;
  view: StudioView;
  area: StudioArea;
  onClose: () => void;
}) {
  const [name, setName] = useState(area.name);
  const [code, setCode] = useState(new Set(area.code));
  const [legacy, setLegacy] = useState(new Set(area.legacy));
  const save = useStudioAction(projectId, (c, id, req: UpdateStudioAreaRequest) =>
    c.studio.updateArea(id, area.id, req),
  );
  const { outline } = view.doc;
  const here = [...(outline?.apps ?? []), ...(outline?.code ?? []).map((f) => f.path)];
  const there = (outline?.legacy ?? []).map((f) => f.path);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>What this {area.kind} covers</DialogTitle>
          <DialogDescription>
            Only these folders are read when you analyse it. "/*" means the files directly in a
            folder.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="area-name">Name</Label>
          <Input id="area-name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className={there.length > 0 ? "grid gap-4 sm:grid-cols-2" : ""}>
          {there.length > 0 && (
            <Folders title="Live app" all={there} picked={legacy} onChange={setLegacy} />
          )}
          <Folders
            title={there.length > 0 ? "New version" : "Folders"}
            all={here}
            picked={code}
            onChange={setCode}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!name.trim() || code.size + legacy.size === 0 || save.isPending}
            onClick={() =>
              save.mutate(
                { name: name.trim(), code: [...code], legacy: [...legacy] },
                { onSuccess: onClose },
              )
            }
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Rows shown at once; the search reaches the rest. */
const SHOWN = 200;

function Folders({
  title,
  all,
  picked,
  onChange,
}: {
  title: string;
  all: string[];
  picked: Set<string>;
  onChange: (picked: Set<string>) => void;
}) {
  const [search, setSearch] = useState("");
  // The picked ones first, as they were when it opened, so ticking doesn't move a row.
  const [first] = useState(() => new Set(picked));
  const q = search.trim().toLowerCase();
  const paths = [...new Set([...first, ...all])].filter((p) => p.toLowerCase().includes(q));
  const toggle = (path: string) => {
    const next = new Set(picked);
    if (!next.delete(path)) next.add(path);
    onChange(next);
  };
  return (
    <fieldset className="min-w-0 space-y-1.5">
      <legend className="text-xs font-medium">
        {title} <span className="font-normal text-muted-foreground">({picked.size} picked)</span>
      </legend>
      <Input
        aria-label={`Search folders: ${title}`}
        placeholder="Search folders"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="h-7 text-xs"
      />
      <ul className="h-64 overflow-y-auto rounded-md border border-border py-1 scroll-thin">
        {paths.slice(0, SHOWN).map((p) => (
          <li key={p}>
            <label className="flex cursor-pointer items-center gap-2 px-2.5 py-1 text-xs hover:bg-accent">
              <input
                type="checkbox"
                checked={picked.has(p)}
                onChange={() => toggle(p)}
                className="accent-primary"
              />
              <span className="min-w-0 truncate font-mono text-2xs" title={p}>
                {p === "." ? "Everything" : p}
              </span>
            </label>
          </li>
        ))}
        {paths.length > SHOWN && (
          <li className="px-2.5 py-1 text-2xs text-muted-foreground">
            {paths.length - SHOWN} more; search to find them
          </li>
        )}
      </ul>
    </fieldset>
  );
}
