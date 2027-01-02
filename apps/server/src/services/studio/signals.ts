import { randomUUID } from "node:crypto";
import {
  type AddStudioSignalRequest,
  STUDIO_SIGNALS_KEPT,
  StudioChange,
  type StudioDoc,
  type StudioEpic,
  type StudioSignal,
  type StudioSource,
  type StudioView,
} from "@codefactory/contracts";
import { z } from "zod";
import { conflict, notFound } from "../errors";
import { readSource } from "../requirements/sources";
import { prepareSourceText } from "../requirements/text";
import { clausesOf, diffClauses } from "./clauses";
import { sourceText } from "./material";
import { parseJsonObject } from "./prompts";
import { plainError } from "./repair";
import type { StudioService } from "./studio-service";
import { visionForScan } from "./vision";

const DRAFT_TIMEOUT_MS = 240_000;

const KIND_LABEL: Record<StudioSignal["kind"], string> = {
  policy: "A policy or procedure changed",
  audit: "An audit or risk finding",
  incident: "A production incident",
  feedback: "User feedback",
  metric: "A metric crossed its line",
};

const SYSTEM = [
  "You are the product strategist for this product. A signal has come in that may move the target: a changed policy clause, an audit finding, an incident, user feedback or a metric.",
  "Find the one capability of the backlog it touches most and propose the change as one epic of small stories with acceptance criteria. Trace each story to the signal (quote clause numbers where there are some).",
  "If the signal needs no change to the product, say so with an empty list of stories.",
  "Answer with one JSON object and nothing else.",
].join(" ");

const Answer = z.object({
  capabilityId: z.string().trim().default(""),
  why: z.string().trim().max(2_000).default(""),
  epicTitle: z.string().trim().max(300).default(""),
  epicSummary: z.string().trim().max(4_000).default(""),
  stories: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(300),
        summary: z.string().trim().max(4_000).default(""),
        acceptanceCriteria: z.array(z.string().trim().min(1).max(1_000)).max(12).default([]),
      }),
    )
    .max(12)
    .default([]),
});

/** A source the watcher can read again: a project file, or a link, Confluence or SharePoint page. */
function rereadable(s: StudioSource): boolean {
  if (s.kind === "file") return true;
  return (
    s.kind === "read" &&
    !!s.url &&
    (s.origin === "fetched" || s.origin === "confluence" || s.origin === "sharepoint")
  );
}

/**
 * Signal-driven change (`docs/product-studio.md`): the policy watcher reads the project's
 * policies and procedures again, splits them into clauses and raises a signal for each source
 * whose clauses changed; the person can add other signals (audit, incident, feedback, metric).
 * A signal is drafted into an epic of proposed stories under the capability it touches, which
 * waits on the person's yes like the rest of the backlog. Nothing goes to the factory unasked.
 */
export class StudioSignals {
  constructor(private readonly studio: StudioService) {}

  private add(projectId: string, signal: StudioSignal) {
    this.studio.update(projectId, (d) => ({
      ...d,
      signals: [signal, ...d.signals].slice(0, STUDIO_SIGNALS_KEPT),
    }));
  }

  /** A signal the person adds. */
  addSignal(projectId: string, req: AddStudioSignalRequest): StudioView {
    this.add(projectId, {
      id: randomUUID(),
      kind: req.kind,
      title: req.title,
      detail: req.detail,
      sourceId: null,
      clauses: [],
      status: "new",
      error: null,
      capabilityId: null,
      epicId: null,
      why: "",
      at: this.studio.now().toISOString(),
    });
    return this.studio.view(projectId);
  }

  dismiss(projectId: string, signalId: string): StudioView {
    this.studio.update(projectId, (d) => ({
      ...d,
      signals: d.signals.map((g) => (g.id === signalId ? { ...g, status: "dismissed" } : g)),
    }));
    return this.studio.view(projectId);
  }

  /** Read the sources again in the background and raise a policy signal for each that changed. */
  check(projectId: string): StudioView {
    if (this.studio.isRunning(projectId, "watch")) {
      throw conflict("Already checking the sources", "studio_watch_running");
    }
    this.studio.runInBackground(projectId, "watch", () => this.watch(projectId));
    return this.studio.view(projectId);
  }

  /** The text a source reads as now, or null when it can't be read again. */
  private async readNow(projectId: string, s: StudioSource): Promise<string | null> {
    if (s.kind === "file") {
      const text = sourceText(this.studio.deps.project(projectId).path, s);
      return text || null;
    }
    if (!rereadable(s) || !s.url) return null;
    const from = s.origin === "fetched" ? "link" : (s.origin as "confluence" | "sharepoint");
    const read = await readSource({ from, url: s.url }, this.studio.deps.readers);
    return prepareSourceText(read.text).text;
  }

  private async watch(projectId: string): Promise<void> {
    const files = this.studio.deps.sourceFiles;
    for (const s of this.studio.doc(projectId).sources.filter(rereadable)) {
      let text: string | null;
      try {
        text = await this.readNow(projectId, s);
      } catch (error) {
        this.studio.deps.log?.(`studio: watching ${s.title}: ${String(error)}`);
        continue;
      }
      if (text === null) continue;
      const at = this.studio.now().toISOString();
      const before = s.kind === "read" ? (files?.read(projectId, s.id) ?? "") : "";
      const changes = s.clauses.length > 0 ? diffClauses(s.clauses, text, before) : [];
      if (s.kind === "read" && changes.length > 0) files?.write(projectId, s.id, text);
      this.studio.update(projectId, (d) => ({
        ...d,
        sources: d.sources.map((x) =>
          x.id === s.id ? { ...x, clauses: clausesOf(text), checkedAt: at } : x,
        ),
      }));
      if (changes.length === 0) continue;
      const counts = (k: string) => changes.filter((c) => c.change === k).length;
      const parts = [
        counts("changed") && `${counts("changed")} changed`,
        counts("added") && `${counts("added")} added`,
        counts("removed") && `${counts("removed")} removed`,
      ].filter(Boolean);
      this.add(projectId, {
        id: randomUUID(),
        kind: "policy",
        title: `${s.title}: ${parts.join(", ")} ${changes.length === 1 ? "clause" : "clauses"}`,
        detail: "",
        sourceId: s.id,
        clauses: changes,
        status: "new",
        error: null,
        capabilityId: null,
        epicId: null,
        why: "",
        at,
      });
    }
  }

  /** Draft a change proposal from a signal, in the background. */
  draft(projectId: string, signalId: string): StudioView {
    const signal = this.studio.doc(projectId).signals.find((g) => g.id === signalId);
    if (!signal) throw notFound("No such signal", "studio_signal_not_found");
    if (signal.status === "drafting") {
      throw conflict("Already drafting a change for this signal", "studio_signal_drafting");
    }
    if (this.studio.doc(projectId).domains.length === 0) {
      throw conflict("Run a scan first, so there is a backlog to change", "studio_no_backlog");
    }
    this.set(projectId, signalId, { status: "drafting", error: null });
    this.studio.runInBackground(projectId, `signal:${signalId}`, () =>
      this.propose(projectId, signalId),
    );
    return this.studio.view(projectId);
  }

  private set(projectId: string, signalId: string, patch: Partial<StudioSignal>) {
    this.studio.update(projectId, (d) => ({
      ...d,
      signals: d.signals.map((g) => (g.id === signalId ? { ...g, ...patch } : g)),
    }));
  }

  private async propose(projectId: string, signalId: string): Promise<void> {
    const doc = this.studio.doc(projectId);
    const signal = doc.signals.find((g) => g.id === signalId);
    if (!signal) return;
    try {
      const text = await this.studio.complete(
        projectId,
        "studio.signal",
        SYSTEM,
        prompt(doc, signal, visionText(this.studio, projectId)),
        {
          timeoutMs: DRAFT_TIMEOUT_MS,
        },
      );
      const answer = Answer.safeParse(parseJsonObject(text));
      if (!answer.success) {
        this.set(projectId, signalId, {
          status: "failed",
          error:
            text === null
              ? "No agent answered. Check Settings, Agents."
              : "The agent's answer couldn't be read. Try again.",
        });
        return;
      }
      const a = answer.data;
      const caps = this.studio.doc(projectId).domains.flatMap((d) => d.capabilities);
      const cap = caps.find((c) => c.id === a.capabilityId) ?? null;
      if (!cap || a.stories.length === 0) {
        this.set(projectId, signalId, {
          status: "proposed",
          why: a.why || "The agent found no change to make for this signal.",
          capabilityId: cap?.id ?? null,
        });
        return;
      }
      const epic: StudioEpic = {
        id: randomUUID(),
        title: a.epicTitle || signal.title.slice(0, 120),
        summary: a.epicSummary,
        source: { kind: "signal", ref: signal.id, label: signal.title.slice(0, 300) },
        stories: a.stories.map((st) => ({
          id: randomUUID(),
          title: st.title,
          summary: st.summary,
          acceptanceCriteria: st.acceptanceCriteria,
          status: "proposed",
          issue: null,
          handedAt: null,
          jira: null,
          factoryItemId: null,
          fromBrainstorm: false,
          kind: "story" as const,
          evidence: [],
        })),
        jira: null,
        review: null,
        decision: null,
      };
      // Like a synthesis, a signal only proposes: the epic waits in Review changes.
      const domain = this.studio
        .doc(projectId)
        .domains.find((dm) => dm.capabilities.some((c) => c.id === cap.id));
      const change: StudioChange = StudioChange.parse({
        id: randomUUID(),
        runId: `signal:${signal.id}`,
        op: "add-epic",
        domain: domain?.name ?? "",
        capabilityId: cap.id,
        epicId: epic.id,
        title: `Add epic ${epic.title} to ${cap.name}`,
        after: [epic.title, epic.summary, ...epic.stories.map((s) => `- ${s.title}`)]
          .filter(Boolean)
          .join("\n"),
        why: a.why,
        epic,
      });
      this.studio.update(projectId, (d) => ({
        ...d,
        changes: [change, ...d.changes],
        signals: d.signals.map((g) =>
          g.id === signalId
            ? {
                ...g,
                status: "proposed",
                capabilityId: cap.id,
                epicId: epic.id,
                why: a.why,
                error: null,
              }
            : g,
        ),
      }));
    } catch (error) {
      this.set(projectId, signalId, { status: "failed", error: plainError(error) });
    }
  }
}

function visionText(studio: StudioService, projectId: string): string {
  const v = visionForScan(studio.deps.project(projectId));
  return v ? v.text : "(no vision file)";
}

function prompt(doc: StudioDoc, signal: StudioSignal, vision: string): string {
  const backlog = doc.domains
    .map(
      (d) =>
        `Domain ${d.name}:\n${d.capabilities
          .map(
            (c) =>
              `  - [${c.id}] ${c.name} (${c.state})${c.summary ? `: ${c.summary.slice(0, 200)}` : ""}`,
          )
          .join("\n")}`,
    )
    .join("\n");
  const clauses = signal.clauses
    .map((c) =>
      c.change === "changed"
        ? `Clause ${c.id} changed.\nWas: ${c.was || "(not kept)"}\nNow: ${c.now}`
        : c.change === "added"
          ? `Clause ${c.id} was added: ${c.now}`
          : `Clause ${c.id} was removed: ${c.was || c.title}`,
    )
    .join("\n\n");
  return [
    `Signal: ${KIND_LABEL[signal.kind]}. ${signal.title}`,
    signal.detail && `Detail:\n${signal.detail}`,
    clauses && `Clause changes:\n${clauses}`,
    `Vision:\n${vision.slice(0, 12_000)}`,
    `Backlog (capability ids in brackets):\n${backlog}`,
    'Answer as {"capabilityId": "<an id from the backlog>", "why": "<one or two sentences>", "epicTitle": "...", "epicSummary": "...", "stories": [{"title": "...", "summary": "...", "acceptanceCriteria": ["..."]}]}.',
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** A drafting signal whose job is gone (the server stopped) reads as failed. */
export function settleSignals(
  doc: StudioDoc,
  running: (job: string) => boolean,
  why: string,
): StudioDoc {
  if (!doc.signals.some((g) => g.status === "drafting" && !running(`signal:${g.id}`))) return doc;
  return {
    ...doc,
    signals: doc.signals.map((g) =>
      g.status === "drafting" && !running(`signal:${g.id}`)
        ? { ...g, status: "failed", error: why }
        : g,
    ),
  };
}
