import type { StudioDoc } from "./studio";
import { inFocus } from "./studio-focus";
import type { StudioLegacyModule } from "./studio-legacy";

/**
 * Whether gap analysis must wait for Parity: with an old app read, its features have to be
 * matched to the new app's capabilities first, and for the whole product (Run all) the matched
 * capabilities in focus compared too, or the gaps found are noise. An area's own run compares its
 * area as it goes, so it waits only for matching. Null when nothing has to wait.
 */
export type StudioParityGate =
  | { kind: "matching" | "match-failed" | "not-matched" | "home-check" }
  | { kind: "compare"; count: number };

export function parityGate(
  doc: StudioDoc,
  inventory: StudioLegacyModule[],
  whole: boolean,
): StudioParityGate | null {
  if (inventory.length === 0 || !doc.sources.some((s) => s.kind === "legacy")) return null;
  const match = doc.legacyMatch;
  if (match?.status === "matching") return { kind: "matching" };
  if (match?.status === "failed") return { kind: "match-failed" };
  if (match?.status !== "done") return { kind: "not-matched" };
  // The agents' home check of what matching left over is part of finishing Parity.
  if (doc.homeCheck?.status === "checking") return { kind: "home-check" };
  if (!whole) return null;
  const withOld = new Set(
    inventory.flatMap((m) =>
      m.features
        .filter((f) => f.capabilityId && f.treatment !== "retire")
        .map((f) => f.capabilityId),
    ),
  );
  const compared = new Set(
    doc.parity.filter((p) => p.status === "done").map((p) => p.capabilityId),
  );
  const count = doc.domains
    .flatMap((d) => d.capabilities)
    .filter((c) => withOld.has(c.id) && !compared.has(c.id) && inFocus(c.scope, doc.focus)).length;
  return count > 0 ? { kind: "compare", count } : null;
}
