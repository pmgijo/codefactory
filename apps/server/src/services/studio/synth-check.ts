import { randomUUID } from "node:crypto";
import {
  STUDIO_CODE_SOURCE,
  STUDIO_EVIDENCE_KEPT,
  type StudioCapability,
  type StudioDebateTurn,
  type StudioScan,
} from "@codefactory/contracts";
import { basisOf } from "./built-check";
import type { DebateLog } from "./debate";
import type { StudioService } from "./studio-service";
import { findCap, replaceCap } from "./synth-settle";
import { verifyClaims } from "./verify";
import { visionForScan } from "./vision";

/** Gaps broken down into stories in one run: the ones that matter most. */
const BREAKDOWNS = 8;
const RANK = { high: 0, medium: 1, low: 2 } as const;
const STATE_WORD = {
  built: "Built",
  partial: "Partly built",
  missing: "Missing",
  unsure: "Not confirmed",
} as const;

/** What the code check needs of the synthesis run it is part of. */
export interface RunHandle {
  projectId: string;
  runId: string;
  edit: (change: (s: StudioScan) => StudioScan) => void;
  step: (line: string) => void;
  stillRunning: () => boolean;
  checkpoint: () => StudioScan["checkpoint"] | null;
}

/** The gaps to break down in one run, by id: the highest impact first, a vision goal's before others. */
export function mostValuable(gaps: StudioCapability[]): string[] {
  const rank = (c: StudioCapability) => RANK[c.gap?.impact ?? "low"] * 2 + (c.gap?.goalId ? 0 : 1);
  return [...gaps]
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, BREAKDOWNS)
    .map((c) => c.id);
}

/**
 * Check each gap the panel named against the whole code (`verify.ts`): built, partly built,
 * missing, or unsure, with file:line citations kept as code evidence. What the check finds goes
 * on the map as fact; a gap it couldn't confirm goes no further. Then plan the breakdowns: the
 * confirmed gaps with no epics or new evidence, the most valuable few.
 */
export async function checkCode(
  studio: StudioService,
  run: RunHandle,
  log: DebateLog,
  start: NonNullable<StudioScan["checkpoint"]>,
): Promise<NonNullable<StudioScan["checkpoint"]> | null> {
  const { projectId } = run;
  const todo = start.checks.filter((id) => !start.checked.includes(id));
  let checked = start.checked.length;
  const total = start.checks.length;
  const vision = visionForScan(studio.deps.project(projectId));
  const goals = new Map((vision?.goals ?? []).map((g) => [g.id, g.title]));
  const claims = todo.flatMap((id) => {
    const found = findCap(start.proposed, id);
    if (!found) return [];
    return [
      {
        id,
        name: found.c.name,
        detail: `${found.c.summary}${found.c.gap ? ` Said to be missing: ${found.c.gap.line}` : ""}`,
        goal: goals.get(found.c.gap?.goalId ?? ""),
      },
    ];
  });
  const say = () => run.step(`Checking each gap against the code: ${checked} of ${total} done`);
  if (claims.length > 0) say();
  const turns = new Map<string, StudioDebateTurn>();
  await verifyClaims(studio, projectId, claims, {
    // From the evals: what a gap check got wrong before.
    rules: [
      'Before calling something missing, or a script fake, look at the back end, the tests and the whole script, not only the buttons on a screen or a summary it prints. When only one layer is shown (the screens or the back end), say the other is unverified and answer "unsure" rather than "missing".',
      'Look in the services, queries, routes and tests shown for a working path behind what the screen shows: a test that exercises it, or a service or query that does it, means it works. A stub, a console log or a commented-out route on its own is not enough to call it "missing" or always failing: look for the real path first, and with none shown, answer "unsure".',
    ],
    wide: true,
    onUsage: log.usage,
    running: run.stillRunning,
    onStart: (c) => {
      const cap = findCap(start.proposed, c.id)?.c;
      if (cap) turns.set(c.id, checkTurn(studio, log, cap, "running", "Reading the files for it"));
    },
    onVerdict: (claim, verdict, error) => {
      if (!run.stillRunning()) return;
      checked++;
      const turn = turns.get(claim.id);
      const cited = verdict ? codeEvidence(studio, projectId, claim.id, verdict.code) : [];
      if (turn)
        log.turn({
          ...turn,
          status: verdict ? "done" : "failed",
          line: verdict ? `${STATE_WORD[verdict.state]}: ${verdict.line}` : (error ?? ""),
          points: verdict?.code.slice(0, 6).map((c) => `${c.location}: ${c.claim}`) ?? [],
          evidence: cited,
        });
      run.edit((s) => {
        const cap = s.checkpoint ? findCap(s.checkpoint.proposed, claim.id)?.c : null;
        if (!s.checkpoint || !cap) return s;
        const cp = {
          ...s.checkpoint,
          checked: [...s.checkpoint.checked, claim.id],
          turns: turn
            ? {
                ...s.checkpoint.turns,
                [claim.id]: [...(s.checkpoint.turns[claim.id] ?? []), turn.id],
              }
            : s.checkpoint.turns,
        };
        // No answer, or no clear one: not confirmed is not the same as missing.
        if (!verdict || verdict.state === "unsure")
          return { ...s, checkpoint: { ...cp, unsure: [...cp.unsure, claim.id] } };
        const evidence = [...new Set([...cap.evidence, ...cited])].slice(0, 200);
        return {
          ...s,
          checkpoint: {
            ...cp,
            proposed: replaceCap(cp.proposed, {
              ...cap,
              ...(verdict.state === "built"
                ? foundBuilt({ ...cap, evidence }, vision?.text, studio.now())
                : {}),
              state: verdict.state,
              gap:
                verdict.state === "built"
                  ? null
                  : {
                      impact: cap.gap?.impact ?? "medium",
                      goalId: cap.gap?.goalId ?? null,
                      line: verdict.line || cap.gap?.line || "Not fully built",
                    },
              evidence,
            }),
          },
        };
      });
      say();
    },
  });
  if (!run.stillRunning()) return null;
  const settled = run.checkpoint();
  if (!settled) return null;
  // How far something on the map is built is the code's to say, not a change to review.
  const facts = new Map(
    settled.checks.flatMap((id) => {
      const c = findCap(settled.proposed, id)?.c;
      return c && !settled.unsure.includes(id) ? [[id, c] as const] : [];
    }),
  );
  const before = new Map(
    studio.doc(projectId).domains.flatMap((d) => d.capabilities.map((c) => [c.id, c] as const)),
  );
  studio.update(projectId, (d) => ({
    ...d,
    domains: d.domains.map((x) => ({
      ...x,
      capabilities: x.capabilities.map((c) => {
        const f = facts.get(c.id);
        const check = f?.state === "built" ? foundBuilt(c, vision?.text, studio.now()) : {};
        return f ? { ...c, state: f.state, gap: f.gap, ...check } : c;
      }),
    })),
  }));
  let planned: NonNullable<StudioScan["checkpoint"]> | null = null;
  run.edit((s) => {
    if (!s.checkpoint) return s;
    const cp = s.checkpoint;
    const targets = mostValuable(
      cp.checks.flatMap((id) => {
        const c = findCap(cp.proposed, id)?.c;
        if (!c || c.state === "built" || cp.unsure.includes(id)) return [];
        const was = before.get(id);
        const fresh =
          !was || was.epics.length === 0 || c.evidence.some((e) => !was.evidence.includes(e));
        return fresh ? [c] : [];
      }),
    );
    planned = { ...cp, targets, planned: true };
    return { ...s, checkpoint: planned };
  });
  return planned;
}

/**
 * A capability its files show is built is settled: it needs no second check, and an earlier one
 * that found it short no longer holds.
 */
function foundBuilt(
  c: StudioCapability,
  vision: string | undefined,
  now: Date,
): Partial<StudioCapability> {
  if (!vision) return {};
  const basis = basisOf(c, vision);
  return {
    target: c.target || c.summary || c.name,
    builtCheck: { verdict: "meets", why: "", basis, at: now.toISOString() },
  };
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
    endedAt: null,
  };
  log.turn(t);
  return t;
}
