import {
  capabilityTrace,
  type FactoryItem,
  type HandStudioStoriesResponse,
  isFactoryMode,
  type Project,
  type StudioDoc,
  type StudioHandoff,
  type StudioStoryProgress,
  type TraceRef,
  traceReferenceLines,
  type WorkType,
} from "@codefactory/contracts";
import { conflict, errorMessage } from "../errors";
import { focusInventory } from "./focus-filter";
import { planOrder, prerequisites, type Where, whereLines } from "./handoff-plan";
import { readInventory } from "./legacy-files";
import { type EpicLegacy, epicLegacy, legacyLines } from "./legacy-handoff";
import { styleLines } from "./source-use";
import { allStories, mapStories } from "./stories";
import type { StudioService } from "./studio-service";
import { visionFile } from "./vision";

/**
 * Whether handing stories to the factory also raises them in a linked Jira project. Off: the
 * person chose to keep hand-off to the local factory only. The Jira code stays for when it's back.
 */
const RAISE_IN_JIRA = false;

/** What the hand-off needs from the factory: making a work item, and reading them. */
export interface StudioFactoryPort {
  /** Make a factory work item for a handed story, queued for a free agent. */
  createItem(projectId: string, draft: StudioFactoryDraft): { id: string };
  /** The factory's work items, to show where each handed story got to. */
  factoryItems(projectId: string): FactoryItem[];
  /** The project's Jira link (CodeFactory's Jira sign-in), to raise each story there too. */
  jira?: StudioJiraPort;
}

/** A handed story as the factory takes it: already typed, so it skips Identify type. */
export interface StudioFactoryDraft {
  workKey: string;
  title: string;
  summary: string;
  acceptanceCriteria: string[];
  type: WorkType;
  /** 0..1, higher first: the gap's impact. */
  score: number;
}

/** What the hand-off needs from Jira: the linked project, and creating an issue in it. */
export interface StudioJiraPort {
  /** "PAY on bank.atlassian.net" when the project is linked to Jira, else null. */
  linked(projectId: string): string | null;
  createIssue(
    projectId: string,
    issue: { type: string; summary: string; description: string; parentKey?: string | null },
  ): Promise<{ key: string; url: string }>;
}

type Row = ReturnType<typeof allStories>[number];

/**
 * The issue body: the story, its acceptance criteria as a checklist (then the vision's quality
 * bar, which every story must meet, and the business rules and contract tests of the legacy
 * features its epic carries over), and where it came from.
 */
export function issueBody(
  row: Row,
  qualityBar: string[] = [],
  legacy: EpicLegacy | null = null,
  style: string[] = [],
  /** Which apps to change, the sources behind it, its size and what it builds on. */
  where: Where | null = null,
  /** The story's capability traced from the old app, for each rule's compare and background. */
  trace: TraceRef | null = null,
): string {
  const { domain, capability, epic, story } = row;
  const index = epic.stories.findIndex((s) => s.id === story.id);
  const siblings = epic.stories.filter((s) => s.id !== story.id && s.status !== "rejected");
  return [
    ...(story.kind === "bug"
      ? ["**Bug:** this app does it differently from the old app it replaces.", ""]
      : []),
    story.summary,
    "",
    "## Acceptance criteria",
    ...(story.acceptanceCriteria.length > 0
      ? story.acceptanceCriteria.map((c) => `- [ ] ${c}`)
      : ["- [ ] (none written yet)"]),
    ...(qualityBar.length > 0
      ? [
          "",
          "Applies to every story (the vision's quality bar):",
          ...qualityBar.map((q) => `- [ ] ${q}`),
        ]
      : []),
    ...(legacy ? legacyLines(legacy, trace ?? undefined) : []),
    ...(style.length > 0
      ? [
          "",
          "## Style to follow",
          "Look at these before building anything a person sees:",
          ...style,
        ]
      : []),
    ...(where ? whereLines(where) : []),
    ...(legacy && trace ? traceReferenceLines(legacy, trace) : []),
    "",
    "## Context",
    `- Capability: ${domain.name} › ${capability.name}`,
    `- Epic: ${epic.title}, part ${index + 1} of ${epic.stories.length}`,
    ...(siblings.length > 0
      ? [`- The rest of the epic: ${siblings.map((s) => s.title).join("; ")}`]
      : []),
    ...(epic.source.label ? [`- Source: ${epic.source.label}`] : []),
    ...(capability.gap ? [`- Gap (${capability.gap.impact} impact): ${capability.gap.line}`] : []),
    "",
    "_Handed to the factory from CodeFactory's Product Studio._",
  ]
    .filter((l, i) => l !== "" || i > 0)
    .join("\n");
}

/** Where a handed story got to, read from the factory work item it became. */
export function storyProgress(item: FactoryItem | undefined): StudioStoryProgress {
  if (!item) return { stage: "waiting", pr: null, factoryItemId: null, sessionId: null };
  const stage: StudioStoryProgress["stage"] =
    item.stage === "merged" || item.stage === "watching"
      ? "merged"
      : item.stage === "rejected" || item.stage === "failed" || item.stage === "reverted"
        ? "closed"
        : item.pr
          ? "pr_open"
          : item.stage === "building" || item.stage === "verifying" || item.stage === "escalated"
            ? "building"
            : "waiting";
  return {
    stage,
    pr: item.pr ? { number: item.pr.number, url: item.pr.url, state: item.stage } : null,
    factoryItemId: item.id,
    sessionId: item.builderSessionId ?? null,
  };
}

const IMPACT_SCORE = { high: 0.9, medium: 0.6, low: 0.3 } as const;

/**
 * Hand-off: each accepted story becomes a factory work item directly, typed as a feature or a
 * bug, with the story, its criteria, the quality bar and any legacy rules, and queued by the
 * gap's impact. The factory builds it like any other item and opens its pull request on GitHub.
 * Where a story got to is read from the factory's items on every read, never stored. When the
 * project is linked to Jira (switched off for now), the story is raised there too.
 */
export class StudioHandoffWork {
  constructor(
    private readonly studio: StudioService,
    private readonly port: StudioFactoryPort | undefined,
  ) {}

  status(project: Project): StudioHandoff {
    if (!this.port) {
      return {
        ready: false,
        reason: "Hand-off isn't available in this setup",
        note: null,
        jira: null,
      };
    }
    const note = !isFactoryMode(project.autonomyMode)
      ? "The factory is off for this project, so stories you send wait in its queue. They start by themselves once you turn it on."
      : project.kind !== "github"
        ? "This project has no GitHub remote, so the factory can't open pull requests for handed stories yet."
        : null;
    return {
      ready: true,
      reason: null,
      note,
      jira: RAISE_IN_JIRA ? this.jiraLink(project.id) : null,
    };
  }

  private jiraLink(projectId: string): string | null {
    try {
      return this.port?.jira?.linked(projectId) ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Raise the story in the linked Jira project too, under a Jira epic for its epic (made on the
   * first story handed from it). Answers the story's key; throws when Jira refuses.
   */
  private async raiseInJira(
    projectId: string,
    jira: StudioJiraPort,
    row: Row,
    body: string,
  ): Promise<{ key: string; url: string }> {
    const epicNow = allStories(this.studio.doc(projectId)).find(
      (r) => r.epic.id === row.epic.id,
    )?.epic;
    let parent = epicNow?.jira ?? null;
    if (!parent) {
      parent = await jira.createIssue(projectId, {
        type: "Epic",
        summary: row.epic.title.slice(0, 250),
        description: [
          row.epic.summary,
          `Capability: ${row.domain.name} › ${row.capability.name}`,
          "Raised from CodeFactory's Product Studio.",
        ]
          .filter(Boolean)
          .join("\n\n"),
      });
      const epicJira = parent;
      this.studio.update(projectId, (doc) => ({
        ...doc,
        domains: doc.domains.map((d) => ({
          ...d,
          capabilities: d.capabilities.map((c) => ({
            ...c,
            epics: c.epics.map((e) => (e.id === row.epic.id ? { ...e, jira: epicJira } : e)),
          })),
        })),
      }));
    }
    return jira.createIssue(projectId, {
      type: "Story",
      summary: row.story.title.slice(0, 250),
      description: body,
      parentKey: parent.key,
    });
  }

  progress(projectId: string, doc: StudioDoc): Record<string, StudioStoryProgress> {
    const handed = allStories(doc).filter((r) => r.story.factoryItemId || r.story.issue);
    if (!this.port || handed.length === 0) return {};
    const items = new Map(this.port.factoryItems(projectId).map((i) => [i.id, i]));
    const out: Record<string, StudioStoryProgress> = {};
    for (const r of handed)
      out[r.story.id] = storyProgress(
        r.story.factoryItemId ? items.get(r.story.factoryItemId) : undefined,
      );
    return out;
  }

  /**
   * Hand over up to `most` accepted stories, highest impact first, for a factory that takes its
   * work from this backlog. An epic's stories go one at a time, each once the one before it has
   * merged or closed, since later ones build on earlier ones.
   */
  async takeAccepted(projectId: string, most: number): Promise<void> {
    const doc = this.studio.doc(projectId);
    const rows = allStories(doc);
    if (!rows.some((r) => r.story.status === "accepted")) return;
    const progress = this.progress(projectId, doc);
    const done = (id: string) => ["merged", "closed"].includes(progress[id]?.stage ?? "waiting");
    const busy = new Set(
      rows.filter((r) => r.story.status === "handed" && !done(r.story.id)).map((r) => r.epic.id),
    );
    // A story whose apps use the apps of another one still to build waits for it to land.
    const open = rows.filter(
      (r) => r.story.status === "accepted" || (r.story.status === "handed" && !done(r.story.id)),
    );
    const pre = prerequisites(doc, open);
    const next: Row[] = [];
    for (const r of rows) {
      if (r.story.status !== "accepted" || busy.has(r.epic.id)) continue;
      if ((pre.get(r.story.id) ?? []).length > 0) continue;
      busy.add(r.epic.id);
      next.push(r);
    }
    const ids = planOrder(doc, next)
      .slice(0, most)
      .map((p) => p.row.story.id);
    if (ids.length > 0) await this.hand(projectId, ids);
  }

  /**
   * Make a factory work item for each accepted story among `storyIds`, highest impact first and
   * an epic's stories together in their order. One that fails is reported, so it can be retried.
   */
  async hand(projectId: string, storyIds: string[]): Promise<HandStudioStoriesResponse> {
    const project = this.studio.deps.project(projectId);
    const status = this.status(project);
    if (!status.ready || !this.port) {
      throw conflict(status.reason ?? "Hand-off isn't available", "studio_handoff_unavailable");
    }
    const qualityBar = visionFile(project).qualityBar;
    const inventory = focusInventory(this.studio.doc(projectId), readInventory(project.path));
    const wanted = new Set(storyIds);
    const doc = this.studio.doc(projectId);
    const all = allStories(doc);
    const picked = all.filter((r) => wanted.has(r.story.id));
    // What it builds on first, then impact, then size; each with where to change it.
    const plan = planOrder(
      doc,
      picked.filter((r) => r.story.status === "accepted"),
    );
    const rows = [
      ...plan.map((p) => p.row),
      ...picked.filter((r) => r.story.status !== "accepted"),
    ];
    const planned = new Map(plan.map((p) => [p.row.story.id, p]));
    const handed: HandStudioStoriesResponse["handed"] = [];
    const failed: HandStudioStoriesResponse["failed"] = [];
    // Jira is a mirror: the first refusal stops it for this hand-off, and the items still go.
    let jira = RAISE_IN_JIRA && this.jiraLink(projectId) ? this.port.jira : undefined;
    let jiraError: string | null = null;
    for (const id of storyIds) {
      if (!rows.some((r) => r.story.id === id))
        failed.push({ storyId: id, message: "No such story" });
    }
    for (const row of rows) {
      if (row.story.status !== "accepted") {
        failed.push({
          storyId: row.story.id,
          message:
            row.story.status === "handed" ? "Already handed to the factory" : "Accept it first",
        });
        continue;
      }
      try {
        const p = planned.get(row.story.id);
        const where = p?.where ?? null;
        const trace: TraceRef = {
          trace: capabilityTrace({
            capability: row.capability,
            area: row.domain.name,
            inventory,
            parity: doc.parity.find((x) => x.capabilityId === row.capability.id),
            evidence: doc.evidence,
            profiles: doc.appProfiles,
            asIs: doc.codebase?.asIs ?? [],
            sameSystems: doc.sameSystems,
          }),
          targets: (where?.targets ?? []).flatMap((t) => t.files),
        };
        const body = issueBody(
          row,
          qualityBar,
          epicLegacy(row.epic.id, inventory),
          styleLines(doc),
          where,
          trace,
        );
        const item = this.port.createItem(projectId, {
          workKey: `studio:${row.story.id}`,
          title: row.story.title.slice(0, 200),
          summary: body.slice(0, 8_000),
          acceptanceCriteria: [...row.story.acceptanceCriteria, ...qualityBar],
          type: row.story.kind === "bug" ? "bug" : "feature",
          score: p?.score ?? IMPACT_SCORE[row.capability.gap?.impact ?? "low"],
        });
        const at = this.studio.now().toISOString();
        this.studio.update(projectId, (doc) =>
          mapStories(doc, (s) =>
            s.id === row.story.id
              ? { ...s, status: "handed", factoryItemId: item.id, handedAt: at }
              : s,
          ),
        );
        let jiraKey: string | null = null;
        if (jira) {
          try {
            const raised = await this.raiseInJira(projectId, jira, row, body);
            jiraKey = raised.key;
            this.studio.update(projectId, (doc) =>
              mapStories(doc, (s) => (s.id === row.story.id ? { ...s, jira: raised } : s)),
            );
          } catch (error) {
            jiraError = `Jira: ${errorMessage(error)}`;
            jira = undefined;
            this.studio.deps.log?.(
              `studio: raising ${row.story.id} in Jira: ${errorMessage(error)}`,
            );
          }
        }
        handed.push({ storyId: row.story.id, itemId: item.id, jiraKey });
      } catch (error) {
        failed.push({ storyId: row.story.id, message: errorMessage(error) });
        this.studio.deps.log?.(`studio: handing ${row.story.id}: ${errorMessage(error)}`);
      }
    }
    return { view: this.studio.view(projectId), handed, failed, jiraError };
  }
}
