import type {
  ContextDraftCheck,
  ContextImport,
  ContextImportSpend,
  ContextImportTopic,
  ContextImportView,
} from "@codefactory/contracts";
import type { CardState, SessionInfo } from "@/components/factory-view/stages";

/**
 * The import view's board (§12.7): a site import placed on its five stages, left to right, with
 * every topic as a card on the stage it is in, which agent has it, what that agent is doing and
 * what it cost, and a lane of what waits on a person. Pure, so the mapping is unit-tested and
 * the view only draws it.
 */

export const IMPORT_STAGES = [
  {
    id: "collect",
    label: "Collect",
    hint: "One agent reads the site in its own browser, within the page and depth limits. CodeFactory copies each page's text itself and keeps it in its data folder, not in the project.",
  },
  {
    id: "plan",
    label: "Plan",
    hint: "One agent groups the pages into topics, so pages about the same thing become one document, and maps each topic to a new document or an update of an existing one.",
  },
  {
    id: "write",
    label: "Write",
    hint: "One agent per topic writes a draft from that topic's pages only.",
  },
  {
    id: "check",
    label: "Check",
    hint: "A separate agent compares each draft with its pages: every rule and value traceable, nothing invented, no secrets or personal data. A failed check goes back to the writer once.",
  },
  {
    id: "review",
    label: "To review",
    hint: "Checked drafts wait for you. Nothing reaches the library, or any agent, until you approve it.",
  },
] as const;

export type ImportStageId = (typeof IMPORT_STAGES)[number]["id"];

/** What a card in the "Waiting on you" lane needs from a person. */
export interface ImportNeed {
  kind: "review" | "review_failed" | "retry" | "answer" | "resume";
  label: string;
}

export interface ImportCard {
  /** `collect`, `plan`, a topic id, or `import` for the import itself in the lane. */
  id: string;
  topic: ContextImportTopic | null;
  title: string;
  /** The slug a topic's draft gets, or the site for the first two stages. */
  detail: string;
  place: ImportStageId;
  state: CardState;
  /** What it is doing now, in a few words. */
  activity: string;
  since: string;
  /** The session working on it, or the last one that did. */
  sessionId: string | null;
  /** That session's provider and model, when known: "Claude Code · sonnet". */
  agent: string | null;
  spend: ContextImportSpend | null;
  check: ContextDraftCheck | null;
  need: ImportNeed | null;
}

export interface ImportBoard {
  stages: Record<ImportStageId, ImportCard[]>;
  /** What only a person can move on, most pressing first. */
  needsYou: ImportCard[];
  /** Agents at work right now. */
  working: number;
}

const DOING: Record<"collect" | "plan" | "write" | "check", string> = {
  collect: "Reading the site",
  plan: "Grouping the pages into topics",
  write: "Writing the draft",
  check: "Comparing the draft with its pages",
};

const WORKING = new Set(["created", "queued", "starting", "running"]);

/** The stage an import is at; a stopped or failed one is at the stage it would carry on from. */
export function importPhase(imp: ContextImport): "collecting" | "planning" | "working" | "done" {
  if (imp.state === "finished") return "done";
  if (imp.state === "stopped" || imp.state === "failed") return imp.resumeTo ?? "working";
  return imp.state;
}

const halted = (imp: ContextImport) => imp.state === "stopped" || imp.state === "failed";

function agentOf(session: SessionInfo | undefined): string | null {
  if (!session?.provider) return null;
  return session.model ? `${session.provider} · ${session.model}` : session.provider;
}

/** How a slot an agent works (or waits for one) reads: its state, what it does, and its need. */
function slotLook(
  imp: ContextImport,
  stage: "collect" | "plan" | "write" | "check",
  running: boolean,
  session: SessionInfo | undefined,
  revising: boolean,
): Pick<ImportCard, "state" | "activity" | "need"> {
  if (halted(imp)) {
    return {
      state: "waiting",
      activity: imp.state === "failed" ? "Not run" : "Stopped",
      need: null,
    };
  }
  if (!running) return { state: "waiting", activity: "Waiting for a free agent", need: null };
  if (session?.status === "waiting") {
    const label = stage === "collect" ? "Asks you (a sign-in, usually)" : "Asks for your approval";
    return { state: "person", activity: label, need: { kind: "answer", label } };
  }
  const fallback = revising && stage === "write" ? "Revising after a failed check" : DOING[stage];
  const starting = session && WORKING.has(session.status) && session.status !== "running";
  return {
    state: "running",
    activity: starting ? "Starting" : (session?.progress ?? fallback),
    need: null,
  };
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

type Sessions = ReadonlyMap<string, SessionInfo>;

/** The Collect card: the one agent that reads the site, and how many pages it saved. */
function collectCard(view: ContextImportView, sessions: Sessions): ImportCard {
  const imp = view.import;
  const at = importPhase(imp) === "collecting";
  const session = imp.collectorSessionId ? sessions.get(imp.collectorSessionId) : undefined;
  const pages = plural(imp.pages.length, "page");
  const look = at
    ? slotLook(imp, "collect", imp.run !== null, session, false)
    : { state: "waiting" as const, activity: `${pages} saved`, need: null };
  return {
    id: "collect",
    topic: null,
    title: imp.host,
    detail: at ? `${pages} of at most ${imp.request.maxPages}` : imp.request.url,
    place: "collect",
    ...look,
    since: at ? (imp.run?.since ?? imp.updatedAt) : imp.createdAt,
    sessionId: imp.collectorSessionId,
    agent: agentOf(session),
    spend: view.spend.collect,
    check: null,
  };
}

/** The Plan card, once collecting is over: the one agent that groups the pages into topics. */
function planCard(view: ContextImportView, sessions: Sessions): ImportCard | null {
  const imp = view.import;
  const phase = importPhase(imp);
  if (phase === "collecting") return null;
  const at = phase === "planning";
  const session = imp.plannerSessionId ? sessions.get(imp.plannerSessionId) : undefined;
  const skipped = imp.skipped.length > 0 ? `, ${plural(imp.skipped.length, "page")} left out` : "";
  const planned = `${plural(imp.topics.length, "topic")} planned${skipped}`;
  const look = at
    ? slotLook(imp, "plan", imp.run !== null, session, false)
    : { state: "waiting" as const, activity: planned, need: null };
  return {
    id: "plan",
    topic: null,
    title: `${plural(imp.pages.length, "page")} to group`,
    detail: imp.request.dir ? `Under ${imp.request.dir}/` : "The planner chooses the folders",
    place: "plan",
    ...look,
    since: at ? (imp.run?.since ?? imp.updatedAt) : imp.updatedAt,
    sessionId: imp.plannerSessionId,
    agent: agentOf(session),
    spend: view.spend.plan,
    check: null,
  };
}

/** A topic whose draft was handed to the person: waiting on them, or decided. */
function reviewLook(
  view: ContextImportView,
  topic: ContextImportTopic,
): Pick<ImportCard, "state" | "activity" | "need"> {
  const failed = topic.check?.verdict === "fail";
  const waits = topic.decision === null && view.pendingDrafts.includes(topic.slug);
  if (!waits) {
    const decided = topic.decision === "rejected" ? "Rejected" : "Approved";
    return { state: "waiting", activity: topic.decision ? decided : "Decided", need: null };
  }
  return failed
    ? {
        state: "person",
        activity: "Check failed",
        need: { kind: "review_failed", label: "Failed its check twice: review it" },
      }
    : {
        state: "person",
        activity: "Passed its check",
        need: { kind: "review", label: "Review the draft" },
      };
}

/** A topic's card, on the stage it is in (a failed one stays where it failed). */
function topicCard(
  view: ContextImportView,
  topic: ContextImportTopic,
  sessions: Sessions,
): ImportCard {
  const imp = view.import;
  const base = {
    id: topic.id,
    topic,
    title: topic.title,
    detail: topic.slug,
    since: topic.stageSince,
    spend: view.spend.topics[topic.id] ?? null,
    check: topic.check,
  };
  if (topic.stage === "failed") {
    const place = topic.failedStage ?? "write";
    const sessionId = place === "check" ? topic.checkerSessionId : topic.writerSessionId;
    return {
      ...base,
      place,
      state: "failed",
      activity: topic.reason ?? "Stopped without a draft",
      sessionId,
      agent: agentOf(sessionId ? sessions.get(sessionId) : undefined),
      need: halted(imp) ? null : { kind: "retry", label: "Stopped without a draft" },
    };
  }
  if (topic.stage === "review") {
    return {
      ...base,
      place: "review",
      ...reviewLook(view, topic),
      sessionId: topic.checkerSessionId,
      agent: null,
    };
  }
  const last = topic.stage === "write" ? topic.writerSessionId : topic.checkerSessionId;
  const sessionId = topic.run?.sessionId ?? last;
  const session = sessionId ? sessions.get(sessionId) : undefined;
  return {
    ...base,
    place: topic.stage,
    ...slotLook(imp, topic.stage, topic.run !== null, session, topic.round > 0),
    sessionId,
    agent: agentOf(session),
  };
}

/** The import itself in the lane, when it stopped or failed. */
function haltCard(imp: ContextImport): ImportCard {
  const failed = imp.state === "failed";
  return {
    id: "import",
    topic: null,
    title: failed ? "The import failed" : "The import is stopped",
    detail: imp.reason ?? "",
    place: "collect",
    state: failed ? "failed" : "person",
    activity: imp.reason ?? "",
    since: imp.updatedAt,
    sessionId: null,
    agent: null,
    spend: null,
    check: null,
    need: {
      kind: "resume",
      label: failed ? "Fix the cause, then resume" : "Resume it or leave it",
    },
  };
}

const NEED_ORDER: ImportNeed["kind"][] = ["resume", "answer", "review_failed", "retry", "review"];

/** The board of an import: its cards by stage and what waits on a person. */
export function importBoard(view: ContextImportView, sessions: Sessions): ImportBoard {
  const imp = view.import;
  const stages: Record<ImportStageId, ImportCard[]> = {
    collect: [collectCard(view, sessions)],
    plan: [],
    write: [],
    check: [],
    review: [],
  };
  const planned = planCard(view, sessions);
  if (planned) stages.plan.push(planned);
  for (const topic of imp.topics) {
    const card = topicCard(view, topic, sessions);
    stages[card.place].push(card);
  }
  const cards = Object.values(stages).flat();
  const needsYou = cards.filter((c) => c.need !== null);
  if (halted(imp)) needsYou.push(haltCard(imp));
  const rank = (c: ImportCard) => NEED_ORDER.indexOf(c.need?.kind ?? "review");
  needsYou.sort((a, b) => rank(a) - rank(b));
  return { stages, needsYou, working: cards.filter((c) => c.state === "running").length };
}

/** Every session the board reads: the collector's, the planner's and each topic's. */
export function importSessionIds(imp: ContextImport): string[] {
  const ids = new Set<string>(imp.sessionIds);
  for (const id of [imp.collectorSessionId, imp.plannerSessionId]) if (id) ids.add(id);
  for (const t of imp.topics) {
    for (const id of [t.writerSessionId, t.checkerSessionId, t.run?.sessionId]) if (id) ids.add(id);
  }
  return [...ids];
}

/** "$0.42", or "Not priced" when no turn had a reported cost or a price to estimate one from. */
export function spendText(spend: ContextImportSpend): string {
  if (spend.turns > 0 && spend.unpricedTurns === spend.turns) return "Not priced";
  // Under ten cents a third digit says more, unless it is a zero ("$0.042", but "$0.09").
  const small = spend.usd > 0 && spend.usd < 0.1;
  return `$${small ? spend.usd.toFixed(3).replace(/0$/, "") : spend.usd.toFixed(2)}`;
}

/** What the figure covers: "3 turns · 12k tokens · 1 turn not priced". */
export function spendTitle(spend: ContextImportSpend): string {
  const k = spend.tokens >= 1000 ? `${Math.round(spend.tokens / 1000)}k` : String(spend.tokens);
  return [
    plural(spend.turns, "turn"),
    `${k} tokens`,
    spend.unpricedTurns > 0 ? `${plural(spend.unpricedTurns, "turn")} not priced` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
