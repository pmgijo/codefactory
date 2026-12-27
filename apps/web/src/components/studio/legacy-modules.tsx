import type { StudioView } from "@codefactory/contracts";
import { CircleCheck, CircleX, History, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";

/**
 * The legacy app's modules, under Sources: each scanned on its own (a deep read of its code into
 * features, business rules and contracts), with what the last scan found.
 */
export function LegacyModules({ projectId, view }: { projectId: string; view: StudioView }) {
  const scan = useStudioAction(projectId, (c, id, module: string) =>
    c.studio.scanLegacy(id, module),
  );
  const { modules, scans, inventory } = view.legacy;
  if (!view.legacy.sourceId) return null;
  return (
    <section className="border-b border-border" data-testid="studio-legacy-modules">
      <header className="flex items-center gap-2 px-5 pt-3 pb-1.5">
        <History className="size-3.5 text-muted-foreground" />
        <h3 className="text-xs font-semibold">Legacy modules</h3>
        <span className="text-2xs text-muted-foreground">
          Scan one at a time. Each module's features, rules and contracts are kept in
          .codefactory/studio/legacy/ in the project, to review and commit like code.
        </span>
      </header>
      {modules.length === 0 && (
        <p className="px-5 pb-3 text-xs text-muted-foreground">
          No modules found in the legacy folder.
        </p>
      )}
      <ul>
        {modules.map((m) => {
          const last = scans.find((s) => s.module === m);
          const mod = inventory.find((i) => i.module === m);
          const rules = mod?.features.reduce((n, f) => n + f.rules.length, 0) ?? 0;
          return (
            <li
              key={m}
              className="flex min-h-9 items-center gap-2.5 border-t border-border px-5 text-[13px]"
            >
              {last?.status === "scanning" ? (
                <Loader2 className="size-3.5 animate-spin text-status-running" />
              ) : last?.status === "failed" ? (
                <CircleX className="size-3.5 text-status-failed" />
              ) : mod ? (
                <CircleCheck className="size-3.5 text-status-done" />
              ) : (
                <span className="size-3.5 rounded-full border border-muted-foreground/50" />
              )}
              <span className="min-w-0 truncate font-mono text-xs">{m}</span>
              <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
                {last?.status === "failed"
                  ? last.error
                  : mod
                    ? `${mod.features.length} features · ${rules} rules · ${mod.contracts.length} contracts`
                    : "Not scanned"}
              </span>
              <Button
                size="xs"
                variant="ghost"
                disabled={last?.status === "scanning" || scan.isPending}
                onClick={() => scan.mutate(m)}
              >
                {mod ? "Scan again" : "Scan"}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
