import type { StudioView } from "@codefactory/contracts";
import { gapStale } from "@/lib/gap-run";
import { currentStateDone, studioWorking } from "@/lib/studio";
import type { StudioPageKey } from "./studio-nav";
import { pendingChanges } from "./synth-bits";

/**
 * Product Studio's four steps, and what to do next. Discovery has three pages (the vision,
 * what exists today, the sources); the others have one each.
 */
export type PhaseKey = "understand" | "compare" | "decide" | "build";

export const PHASES: { key: PhaseKey; label: string; page: StudioPageKey; about: string }[] = [
  {
    key: "understand",
    label: "Discovery",
    page: "vision",
    about: "What the product is for, what exists today, and what people ask for",
  },
  {
    key: "compare",
    label: "Gap analysis",
    page: "synthesize",
    about: "Finds the gaps worth closing",
  },
  { key: "decide", label: "Decisions", page: "review", about: "Say yes or no to each gap" },
  { key: "build", label: "Backlog", page: "backlog", about: "Send what you accepted to be built" },
];

/** The step a page belongs to; settings belongs to none. */
export function phaseOf(page: StudioPageKey): PhaseKey | null {
  if (page === "synthesize" || page === "scans") return "compare";
  if (page === "review") return "decide";
  if (page === "backlog") return "build";
  return page === "settings" ? null : "understand";
}

const stories = (view: StudioView) =>
  view.doc.domains.flatMap((d) => d.capabilities.flatMap((c) => c.epics.flatMap((e) => e.stories)));

/** Whether what exists today is known: the code, and the old app when modernising one. */
export function existingDone(view: StudioView): boolean {
  if (!currentStateDone(view)) return false;
  // An old app that was added counts, whatever the first question was answered.
  if (view.doc.start !== "modernise" && !view.doc.currentApp) return true;
  return (
    view.doc.currentApp?.status === "done" ||
    (view.doc.sources.some((s) => s.kind === "legacy") && view.legacy.inventory.length > 0)
  );
}

/** Which steps are done, from what the studio holds. */
export function phaseDone(view: StudioView): Record<PhaseKey, boolean> {
  // A comparison that is running again replaces what waits, so it isn't done until it ends.
  const ran =
    view.doc.scans[0]?.status !== "running" && view.doc.scans.some((s) => s.status === "done");
  return {
    understand: existingDone(view) && view.vision.goals.length > 0,
    compare: ran,
    decide: ran && pendingChanges(view.doc).length === 0,
    build: stories(view).some((s) => s.status === "handed"),
  };
}

/** What waits for a yes or no, told apart: "13 gaps and 6 questions". Empty when nothing does. */
export function waitingWords(doc: StudioView["doc"]): string {
  const pending = pendingChanges(doc);
  const questions = pending.filter((c) => c.op === "dispute" || c.op === "conflict").length;
  const words = (n: number, one: string) => (n > 0 ? [`${n} ${one}${n === 1 ? "" : "s"}`] : []);
  return [...words(pending.length - questions, "gap"), ...words(questions, "question")].join(
    " and ",
  );
}

export interface NextStep {
  /** Null when the thing to do is on the factory's page. */
  page: StudioPageKey | "factory";
  label: string;
}

/** The first thing still to do, in order; null while the studio works on it. */
export function nextStep(view: StudioView): NextStep | null {
  if (view.doc.scans[0]?.status === "running") return null;
  // What to achieve comes before what exists, so the current app doesn't limit it.
  if (view.vision.goals.length === 0) return { page: "vision", label: "Set the target vision" };
  if (!existingDone(view))
    return studioWorking(view) ? null : { page: "current", label: "Read what exists today" };
  const waiting = waitingWords(view.doc);
  // Gaps from a run before the apps or the vision changed are brought up to date first.
  if (waiting && gapStale(view)) return { page: "synthesize", label: "Update the gap analysis" };
  if (waiting) return { page: "review", label: `Decide on ${waiting}` };
  const all = stories(view);
  const ready = all.filter((s) => s.status === "accepted").length;
  if (ready > 0)
    return {
      page: "backlog",
      label: `Send ${ready} ${ready === 1 ? "story" : "stories"} to be built`,
    };
  if (!view.doc.scans.some((s) => s.status === "done"))
    return { page: "synthesize", label: "Run the gap analysis" };
  return all.some((s) => s.status === "handed")
    ? { page: "factory", label: "Follow the work" }
    : null;
}
