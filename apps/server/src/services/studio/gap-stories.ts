import {
  draftIdOf,
  gapCapability,
  type StudioCapability,
  type StudioChange,
  type StudioDomain,
  StudioEpic,
  type StudioGoal,
  StudioStory,
} from "@codefactory/contracts";

/**
 * A story for each gap the person accepts. A gap on a capability (a new one, or one the code does
 * only partly) can be accepted with no story to build it, so Plan drafts one: its acceptance
 * criteria come from the old app's rule or the vision goal the gap traces to. It waits as
 * proposed, for a yes in the backlog. The drafted story's id is the gap's, so it is drafted once.
 */

/** The map with one proposed story added for an accepted gap, under the capability. */
export function draftStory(
  domains: StudioDomain[],
  change: StudioChange,
  goals: StudioGoal[],
): StudioDomain[] {
  const next: StudioDomain[] = structuredClone(domains);
  const cap = gapCapability(next, change);
  if (!cap) return domains;
  const story = StudioStory.parse({
    id: draftIdOf(change.id),
    title: change.title.slice(0, 300),
    summary: (change.why || change.after || "").slice(0, 4_000),
    acceptanceCriteria: criteria(change, cap, goals),
    status: "proposed",
    evidence: change.evidence.slice(0, 40),
  });
  const epicId = `ep-gaps-${cap.id}`.slice(0, 200);
  let epic = cap.epics.find((e) => e.id === epicId);
  if (!epic) {
    epic = StudioEpic.parse({
      id: epicId,
      title: "Close the accepted gaps",
      summary: "One story for each gap you accepted in Decisions, drafted for you to review.",
      source: { kind: "code", ref: null, label: "Accepted gaps" },
    });
    cap.epics.push(epic);
  }
  epic.stories.push(story);
  return next;
}

/** What "done" means for the gap: the old rule it carries over, the goal it serves, or itself. */
function criteria(change: StudioChange, cap: StudioCapability, goals: StudioGoal[]): string[] {
  const out: string[] = [];
  const p = change.parity;
  if (p?.ruleId) out.push(`Verify: [${p.ruleId}] ${p.legacySays || p.subject}`);
  else if (p?.legacySays) out.push(`Does what the old app does: ${p.legacySays}`);
  const goal = goals.find((g) => g.id === (change.capability?.gap ?? cap.gap)?.goalId);
  if (goal) out.push(`Meets the vision goal: ${goal.title}`);
  const gap = (change.capability?.gap ?? cap.gap)?.line;
  if (gap) out.push(`Closes the gap: ${gap}`);
  if (out.length === 0) out.push(change.after?.split("\n")[0] || `Does: ${change.title}`);
  return [...new Set(out.map((c) => c.slice(0, 1_000)))].slice(0, 5);
}
