import { randomUUID } from "node:crypto";
import {
  addStudioUsage,
  STUDIO_CODE_SOURCE,
  STUDIO_EVIDENCE_KEPT,
  type StudioCapability,
  type StudioDebateTurn,
  type StudioScan,
} from "@codefactory/contracts";
import { askJson, eachLimited } from "./ask";
import { searchCode, searchTerms, unitsOf } from "./code-index";
import type { DebateLog } from "./debate";
import type { StudioService } from "./studio-service";
import { VERIFY_SYSTEM, VerifyAnswer, verifyBrief } from "./synth-prompts";
import { findCap, replaceCap } from "./synth-settle";

/** Capabilities checked against the code at the same time. */
const CHECK_LANES = 4;
const STATE_WORD = { built: "Built", partial: "Partly built", missing: "Missing" } as const;

/** What the code check needs of the synthesis run it is part of. */
export interface RunHandle {
  projectId: string;
  runId: string;
  edit: (change: (s: StudioScan) => StudioScan) => void;
  step: (line: string) => void;
  stillRunning: () => boolean;
  checkpoint: () => StudioScan["checkpoint"] | null;
}

/**
 * Check each capability against the code (a few at a time): search the units whose profiles
 * match it, and have the codebase analyst judge built, partly built or missing with file:line
 * citations, kept as code evidence. Then plan the breakdowns: the gaps that have no epics, or
 * new evidence.
 */
export async function checkCode(
  studio: StudioService,
  run: RunHandle,
  log: DebateLog,
  start: NonNullable<StudioScan["checkpoint"]>,
): Promise<NonNullable<StudioScan["checkpoint"]> | null> {
  const { projectId } = run;
  const root = studio.deps.project(projectId).path;
  const units = unitsOf(studio.doc(projectId).appProfiles.filter((p) => p.status === "done"));
  const todo = start.checks.filter((id) => !start.checked.includes(id));
  let checked = start.checked.length;
  const total = start.checks.length;
  await eachLimited(todo, CHECK_LANES, async (id) => {
    if (!run.stillRunning()) return;
    const current = run.checkpoint();
    const found = current ? findCap(current.proposed, id) : null;
    if (!current || !found) return;
    run.step(`Checking the code: ${found.d.name} › ${found.c.name} (${checked + 1} of ${total})`);
    const doc = studio.doc(projectId);
    const dismissed = new Set(doc.dismissed);
    const mine = doc.evidence
      .filter((e) => !dismissed.has(e.id))
      .filter((e) => e.capabilityId === id || found.c.evidence.includes(e.id));
    const terms = searchTerms(found.c, mine);
    const hits = searchCode(root, units, terms);
    const searched = [...new Set(hits.map((h) => h.at.split("/").slice(0, 2).join("/")))];
    const turn = checkTurn(studio, log, found.c, "running", "Searching the code that matches it");
    const asked = await askJson(
      studio,
      projectId,
      "studio.verify",
      VERIFY_SYSTEM,
      verifyBrief(doc, found.d.name, found.c, searched, hits),
      VerifyAnswer,
      {
        onUsage: (u) => {
          turn.usage = turn.usage ? addStudioUsage(turn.usage, u) : u;
          log.usage(u);
        },
      },
    );
    checked++;
    if (!asked.ok) {
      log.turn({ ...turn, status: "failed", line: asked.error, raw: asked.raw ?? "" });
      run.edit((s) =>
        s.checkpoint
          ? { ...s, checkpoint: { ...s.checkpoint, checked: [...s.checkpoint.checked, id] } }
          : s,
      );
      return;
    }
    const cited = codeEvidence(studio, projectId, id, asked.data.code);
    log.turn({
      ...turn,
      status: "done",
      verdict: null,
      line: `${STATE_WORD[asked.data.state]}: ${asked.data.line || "judged from the matching code."}`,
      points: asked.data.code.slice(0, 6).map((c) => `${c.location}: ${c.claim}`),
      evidence: cited,
    });
    run.edit((s) => {
      if (!s.checkpoint) return s;
      const cap = findCap(s.checkpoint.proposed, id)?.c;
      if (!cap) return s;
      const state = asked.data.state;
      return {
        ...s,
        checkpoint: {
          ...s.checkpoint,
          checked: [...s.checkpoint.checked, id],
          turns: { ...s.checkpoint.turns, [id]: [...(s.checkpoint.turns[id] ?? []), turn.id] },
          proposed: replaceCap(s.checkpoint.proposed, {
            ...cap,
            state,
            gap:
              state === "built"
                ? null
                : (cap.gap ?? {
                    impact: "medium",
                    line: asked.data.line || "Not fully built",
                    goalId: null,
                  }),
            evidence: [...new Set([...cap.evidence, ...cited])].slice(0, 200),
          }),
        },
      };
    });
  });
  if (!run.stillRunning()) return null;
  // Plan the breakdowns from what the check found.
  const doc = studio.doc(projectId);
  const before = new Map(doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, c])));
  let planned: NonNullable<StudioScan["checkpoint"]> | null = null;
  run.edit((s) => {
    if (!s.checkpoint) return s;
    const cp = s.checkpoint;
    const targets = cp.checks.filter((id) => {
      const c = findCap(cp.proposed, id)?.c;
      if (!c || c.state === "built") return false;
      const was = before.get(id);
      return !was || was.epics.length === 0 || c.evidence.some((e) => !was.evidence.includes(e));
    });
    planned = { ...cp, targets, planned: true };
    return { ...s, checkpoint: planned };
  });
  return planned;
}

/**
 * What the matching code shows, kept as code evidence for the capability (file:line citations),
 * beside the evidence read from the sources. Answers the evidence ids.
 */
function codeEvidence(
  studio: StudioService,
  projectId: string,
  capabilityId: string,
  code: { location: string; claim: string }[],
): string[] {
  if (code.length === 0) return [];
  const at = studio.now().toISOString();
  const items = code.map((c) => ({
    id: randomUUID(),
    sourceId: STUDIO_CODE_SOURCE,
    location: c.location,
    claim: c.claim,
    kind: "code" as const,
    capabilityId,
    at,
  }));
  studio.update(projectId, (d) => {
    // A check run again replaces that capability's earlier file:line evidence.
    const evidence = d.evidence.filter(
      (e) =>
        !(
          e.capabilityId === capabilityId &&
          e.sourceId === STUDIO_CODE_SOURCE &&
          !e.id.startsWith("app:")
        ),
    );
    return { ...d, evidence: [...evidence, ...items].slice(-STUDIO_EVIDENCE_KEPT) };
  });
  return items.map((e) => e.id);
}

/** The codebase analyst's check of one capability, as a debate turn under its name. */
function checkTurn(
  studio: StudioService,
  log: DebateLog,
  cap: StudioCapability,
  status: StudioDebateTurn["status"],
  line: string,
): StudioDebateTurn {
  const t: StudioDebateTurn = {
    id: randomUUID(),
    step: "check",
    round: 1,
    concern: null,
    who: "codebase",
    about: cap.name,
    capabilityId: cap.id,
    status,
    verdict: null,
    line,
    points: [],
    evidence: [],
    usage: null,
    raw: "",
    at: studio.now().toISOString(),
  };
  log.turn(t);
  return t;
}
