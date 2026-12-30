import {
  parityGate,
  type StudioArea,
  type StudioAreaWork,
  type StudioParityItem,
  type StudioView,
} from "@codefactory/contracts";
import type { StepState } from "./step-mark";
import { waitingWords } from "./studio-steps";

/** What the areas list shows for each area: how its work stands, and what differs, by type. */

/** The types differences are told apart by, in the order they matter. */
const TYPES: { label: string; has: (i: StudioParityItem) => boolean }[] = [
  { label: "calls to other systems", has: (i) => i.contractId !== "" || i.kind === "contract" },
  { label: "values", has: (i) => i.kind === "enum" },
  { label: "ways through", has: (i) => i.kind === "navigation" },
  { label: "fields", has: (i) => i.kind === "field" },
  { label: "business rules", has: () => true },
];

const open = (i: StudioParityItem) => i.result === "different" || i.result === "missing";

/** "3 calls to other systems, 2 values": each difference counted once, under its first type. */
export function differencesByType(items: StudioParityItem[]): { label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const i of items.filter(open)) {
    const type = TYPES.find((t) => t.has(i));
    if (type) counts.set(type.label, (counts.get(type.label) ?? 0) + 1);
  }
  return TYPES.flatMap((t) => {
    const count = counts.get(t.label);
    return count ? [{ label: t.label, count }] : [];
  });
}

export interface AreaRow {
  area: StudioArea;
  work: StudioAreaWork | undefined;
  state: StepState;
  /** Files of this app and of the old app's code in its folders. */
  files: number;
  olderFiles: number;
  /** One line on how it stands. */
  line: string;
  differences: { label: string; count: number }[];
  /** Whether something of it waits in Decisions. */
  waits: boolean;
}

const covers = (folder: string, path: string) =>
  folder === "." || path === folder || path.startsWith(`${folder}/`);

/** Files in an area's folders, from the outline. */
function filesIn(folders: string[], outline: { path: string; files: number }[]): number {
  return outline
    .filter((f) => folders.some((x) => covers(x, f.path)))
    .reduce((n, f) => n + f.files, 0);
}

export function areaRows(view: StudioView, kind: StudioArea["kind"]): AreaRow[] {
  const { doc } = view;
  return doc.areas
    .filter((a) => a.kind === kind)
    .map((area) => {
      const work = doc.areaWork.find((w) => w.areaId === area.id);
      const mine = new Set(work?.capabilityIds ?? []);
      const items = doc.parity.filter((p) => mine.has(p.capabilityId)).flatMap((p) => p.items);
      const changes = work?.runId ? doc.changes.filter((c) => c.runId === work.runId) : [];
      const waiting = waitingWords({ ...doc, changes });
      const run = doc.scans.find((s) => s.id === work?.runId);
      return {
        area,
        work,
        state: !work
          ? "todo"
          : work.status === "done"
            ? "done"
            : work.status === "failed"
              ? "failed"
              : "now",
        files: filesIn(area.code, doc.outline?.code ?? []),
        olderFiles: filesIn(area.legacy, doc.outline?.legacy ?? []),
        line: !work
          ? ""
          : work.status === "reading"
            ? (work.step ?? "Reading the code")
            : work.status === "analysing"
              ? run?.summary || "Finding the gaps"
              : work.status === "failed"
                ? (work.error ?? "It stopped")
                : waiting
                  ? `${waiting} to decide`
                  : "Nothing waits for you",
        differences: differencesByType(items),
        waits: waiting !== "",
      };
    });
}

/** Whether Studio is busy in a way that stops an area from being analysed. */
/** What Parity still has to finish before gap analysis runs, in a few plain words, or null. */
export function parityFirst(view: StudioView, whole: boolean): string | null {
  const gate = parityGate(view.doc, view.legacy.inventory, whole);
  if (!gate) return null;
  if (gate.kind === "matching") {
    const m = view.doc.legacyMatch;
    return `Finish Gap analysis first: matching is still running${m?.step ? ` (${m.step})` : ""}.`;
  }
  if (gate.kind === "match-failed")
    return "Finish Gap analysis first: matching stopped. Read either app again to retry.";
  if (gate.kind === "home-check") {
    const h = view.doc.homeCheck;
    return `Finish Gap analysis first: the agents are placing old features (${(h?.done ?? 0).toLocaleString()} of ${(h?.total ?? 0).toLocaleString()} checked).`;
  }
  if (gate.kind !== "compare")
    return "Finish Gap analysis first: the old app's features aren't matched to the new app yet.";
  return `Finish Gap analysis first: compare ${gate.count.toLocaleString()} ${gate.count === 1 ? "capability" : "capabilities"} with the old app.`;
}

export const areaBusy = (view: StudioView): boolean =>
  parityFirst(view, false) !== null ||
  view.doc.areaWork.some((w) => w.status === "reading" || w.status === "analysing") ||
  view.doc.scans.some((s) => s.status === "running") ||
  view.doc.codebase?.status === "indexing" ||
  view.doc.legacyScans.some((s) => s.status === "scanning") ||
  view.doc.parity.some((p) => p.status === "checking");

/** Why an area can't be run just now, in a line people can see; null when it can. */
export function areaBusyReason(view: StudioView): string | null {
  const { doc } = view;
  const first = parityFirst(view, false);
  if (first) return first;
  const reading = doc.legacyScans.filter((s) => s.status === "scanning");
  if (doc.scans.some((s) => s.status === "running"))
    return "Run all is going; areas can be run when it finishes.";
  const area = doc.areaWork.find((w) => w.status === "reading" || w.status === "analysing");
  if (area) {
    const name = doc.areas.find((a) => a.id === area.areaId)?.name ?? "another area";
    return `Studio is checking ${name}; the next area can be run when it finishes.`;
  }
  if (doc.codebase?.status === "indexing")
    return "Studio is reading the new app; areas can be run when it finishes.";
  if (reading.length > 0)
    return `Studio is reading the old app (${reading
      .map((s) => s.module)
      .slice(0, 2)
      .join(
        ", ",
      )}${reading.length > 2 ? ` and ${reading.length - 2} more` : ""}); areas can be run when it finishes.`;
  if (doc.parity.some((p) => p.status === "checking"))
    return "Studio is comparing the two apps; areas can be run when it finishes.";
  return null;
}

/** From here on, reading everything first is slow enough that one area at a time is better. */
export const isLarge = (view: StudioView) =>
  view.code.lines > 300_000 || view.code.sourceFiles > 3_000;

/** The systems the old app calls, each with how many calls and whether it changes too. */
export function systemsCalled(view: StudioView): {
  name: string;
  calls: string[];
  changed: boolean;
  state: "same" | "changed" | "dropped";
  /** The person chose for it, rather than it standing at the default. */
  decided: boolean;
}[] {
  const changed = new Set(view.doc.changedSystems.map((s) => s.toLowerCase()));
  const dropped = new Set((view.doc.droppedSystems ?? []).map((s) => s.toLowerCase()));
  const same = new Set((view.doc.sameSystems ?? []).map((s) => s.toLowerCase()));
  const out = new Map<
    string,
    {
      name: string;
      calls: string[];
      changed: boolean;
      state: "same" | "changed" | "dropped";
      decided: boolean;
    }
  >();
  for (const c of view.legacy.inventory.flatMap((m) => m.contracts)) {
    const name = c.system || c.name;
    const key = name.toLowerCase();
    const state = dropped.has(key) ? "dropped" : changed.has(key) ? "changed" : "same";
    const decided = state !== "same" || same.has(key);
    const at = out.get(key) ?? { name, calls: [], changed: changed.has(key), state, decided };
    at.calls.push(c.target || c.name);
    out.set(key, at);
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}
