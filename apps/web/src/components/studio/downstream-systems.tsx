import type { StudioView } from "@codefactory/contracts";
import { useStudioAction } from "@/lib/studio";
import { systemsCalled } from "./area-rows";

/**
 * The other systems the live app calls. One that stays as it is has to get exactly the same
 * calls from the new version; the person says when one changes too.
 */
export function DownstreamSystems({ projectId, view }: { projectId: string; view: StudioView }) {
  const set = useStudioAction(projectId, (c, id, req: { system: string; changed: boolean }) =>
    c.studio.setSystem(id, req.system, req.changed),
  );
  const systems = systemsCalled(view);
  if (systems.length === 0) return null;
  return (
    <section
      className="overflow-clip rounded-lg border border-border bg-card"
      data-testid="studio-systems"
    >
      <div className="flex min-h-9 items-center gap-2 border-b border-border bg-muted/70 px-4 py-1.5">
        <span className="shrink-0 text-xs font-semibold">Systems it calls</span>
        <span className="min-w-0 truncate text-2xs text-muted-foreground">
          The new version must send an unchanged system exactly what it gets today: endpoint, fields
          and values. Applies from the next comparison.
        </span>
      </div>
      <ul className="divide-y divide-border/60">
        {systems.map((s) => (
          <li key={s.name} className="flex min-h-10 items-center gap-3 px-4 py-1.5 text-xs">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{s.name}</p>
              <p
                className="truncate font-mono text-3xs text-muted-foreground"
                title={s.calls.join("\n")}
              >
                {s.calls.join(" · ")}
              </p>
            </div>
            <select
              aria-label={`Does ${s.name} change?`}
              className="h-7 rounded-md border border-input bg-background px-2 text-xs"
              value={s.changed ? "changed" : "same"}
              disabled={set.isPending}
              onChange={(e) =>
                set.mutate({ system: s.name, changed: e.target.value === "changed" })
              }
            >
              <option value="same">Stays the same</option>
              <option value="changed">Changes too</option>
            </select>
          </li>
        ))}
      </ul>
    </section>
  );
}
