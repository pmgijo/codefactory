import type { StudioLegacyFeature, StudioLegacyModule } from "@codefactory/contracts";
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { useStudioAction } from "@/lib/studio";

/**
 * The person's calls on old features, many at once, each batch one request with one Undo. The
 * last batches are kept on this machine for a while, so a click made by mistake is easy to find
 * and take back after its toast has gone.
 */

export type Item = { m: StudioLegacyModule; f: StudioLegacyFeature };
export type Call = {
  featureId: string;
  capabilityId?: string | null;
  treatment?: "carry" | "retire" | null;
  reason?: string | null;
};
export type Recent = { at: string; what: string; names: string[]; was: Call[] };

const KEEP = 12;
const keyOf = (projectId: string) => `codefactory.studio.recent.${projectId}`;
const listeners = new Set<() => void>();
const cache = new Map<string, Recent[]>();

function read(projectId: string): Recent[] {
  const hit = cache.get(projectId);
  if (hit) return hit;
  let out: Recent[] = [];
  try {
    const raw = localStorage.getItem(keyOf(projectId));
    if (raw) out = JSON.parse(raw) as Recent[];
  } catch {
    out = [];
  }
  cache.set(projectId, out);
  return out;
}

function write(projectId: string, list: Recent[]) {
  cache.set(projectId, list);
  try {
    localStorage.setItem(keyOf(projectId), JSON.stringify(list));
  } catch {
    // Kept for this visit only.
  }
  for (const l of listeners) l();
}

/** What makes two batches the same: the same call on the same features. */
const signature = (r: Recent) =>
  `${r.what}|${r.was
    .map((c) => c.featureId)
    .sort()
    .join(",")}`;

/** The batches with any repeat left out (a double click, or the same call from two tabs). */
export function distinctRecent(list: Recent[]): Recent[] {
  const seen = new Set<string>();
  return list.filter((r) => {
    const k = signature(r);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** The last batches of calls on old features, newest first. */
export function useRecent(projectId: string): Recent[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => read(projectId),
  );
}

export function useBatch(projectId: string) {
  const set = useStudioAction(projectId, (c, id, items: Call[]) =>
    c.studio.updateLegacyFeatures(id, { items }),
  );
  const undo = (r: Recent) =>
    set.mutate(r.was, {
      onSuccess: () =>
        write(
          projectId,
          read(projectId).filter((x) => signature(x) !== signature(r)),
        ),
    });
  return {
    isPending: set.isPending,
    undo,
    run: (items: Item[], call: (i: Item) => Call | null, what: string) => {
      const calls = items.map(call).filter((c): c is Call => c !== null);
      if (calls.length === 0) return;
      const asked = new Set(calls.map((c) => c.featureId));
      const hit = items.filter((i) => asked.has(i.f.id));
      const entry: Recent = {
        at: new Date().toISOString(),
        what,
        names: hit.slice(0, 5).map((i) => i.f.name),
        was: hit.map((i) => ({
          featureId: i.f.id,
          capabilityId: i.f.capabilityId,
          treatment: i.f.treatment,
          reason: i.f.retireReason,
        })),
      };
      set.mutate(calls, {
        onSuccess: () => {
          write(projectId, [entry, ...read(projectId)].slice(0, KEEP));
          toast(
            `${what}: ${calls.length.toLocaleString()} old ${calls.length === 1 ? "feature" : "features"}`,
            {
              duration: 10_000,
              action: { label: "Undo", onClick: () => undo(entry) },
            },
          );
        },
      });
    },
  };
}
