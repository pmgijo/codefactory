import { randomUUID } from "node:crypto";
import type { StudioChange, StudioDomain, StudioEpic, StudioStory } from "@codefactory/contracts";
import { mapIds, stableId } from "./ids";

/** One accepted change applied to the map. */

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

const findCap = (domains: StudioDomain[], id: string | null) =>
  domains.flatMap((d) => d.capabilities).find((c) => c.id === id);

/** The map with one accepted change applied; null when what it changes is no longer there. */
/** Accepting a change is the person's yes to the stories it adds: they arrive accepted. */
const yes = (s: StudioStory): StudioStory =>
  s.status === "proposed" ? { ...s, status: "accepted" } : s;
const epicYes = (e: StudioEpic): StudioEpic => ({ ...e, stories: e.stories.map(yes) });

export function applyChange(domains: StudioDomain[], change: StudioChange): StudioDomain[] | null {
  const next: StudioDomain[] = structuredClone(domains);
  const cap = findCap(next, change.capabilityId);
  switch (change.op) {
    case "add-capability": {
      if (!change.capability) return null;
      if (cap) return next;
      let domain = next.find((d) => key(d.name) === key(change.domain));
      if (!domain) {
        domain = {
          id: stableId("dom", change.domain || "Other", mapIds(next)),
          name: change.domain || "Other",
          summary: "",
          capabilities: [],
        };
        next.push(domain);
      }
      domain.capabilities.push({
        ...change.capability,
        epics: change.capability.epics.map(epicYes),
      });
      return next;
    }
    case "edit-capability": {
      if (!cap || !change.fields) return null;
      Object.assign(cap, change.fields);
      if (cap.state === "built") cap.gap = null;
      cap.evidence = [...new Set([...cap.evidence, ...change.evidence])].slice(0, 200);
      return next;
    }
    case "merge-capabilities": {
      if (!cap) return null;
      for (const d of next) {
        for (const m of d.capabilities.filter((c) => change.mergeIds.includes(c.id))) {
          cap.epics.push(...m.epics);
          cap.evidence = [...new Set([...cap.evidence, ...m.evidence])].slice(0, 200);
        }
        d.capabilities = d.capabilities.filter((c) => !change.mergeIds.includes(c.id));
      }
      return next.filter((d) => d.capabilities.length > 0);
    }
    case "add-epic": {
      if (!change.epic) return null;
      // The work on a capability not yet on the map brings the capability with it.
      if (!cap && change.capability) {
        const withCap = applyChange(next, {
          ...change,
          op: "add-capability",
          capability: { ...change.capability, epics: [] },
        });
        return withCap ? applyChange(withCap, change) : null;
      }
      if (!cap) return null;
      if (!cap.epics.some((e) => e.id === change.epic?.id)) cap.epics.push(epicYes(change.epic));
      return next;
    }
    case "add-story":
    case "edit-story": {
      const epic = cap?.epics.find((e) => e.id === change.epicId);
      if (!epic || !change.story) return null;
      const at = epic.stories.findIndex((s) => s.id === change.storyId);
      if (change.op === "add-story") {
        if (at < 0) epic.stories.push(yes(change.story));
        return next;
      }
      const old = epic.stories[at];
      if (!old) return null;
      epic.stories[at] = {
        ...old,
        title: change.story.title,
        summary: change.story.summary,
        acceptanceCriteria: change.story.acceptanceCriteria,
        evidence: change.story.evidence,
      };
      return next;
    }
    case "add-bug": {
      if (!cap || !change.story) return null;
      // Bugs gather under one epic per capability, so they read apart from new work.
      let epic = cap.epics.find((e) => key(e.title) === key(BUG_EPIC));
      if (!epic) {
        epic = {
          id: randomUUID(),
          title: BUG_EPIC,
          summary: "Where this app does something differently from the old app it replaces.",
          source: { kind: "code", ref: null, label: "Parity check" },
          stories: [],
          jira: null,
          review: null,
          decision: null,
        };
        cap.epics.push(epic);
      }
      if (!epic.stories.some((s) => s.id === change.story?.id))
        epic.stories.push({ ...yes(change.story), kind: "bug" });
      return next;
    }
    case "conflict":
    case "dispute":
      return next;
  }
}

/** The epic a capability's bugs from the parity check sit under. */
export const BUG_EPIC = "Fix differences from the old app";
