import {
  FACTORY_INTAKE_SOURCE_NAMES,
  type FactoryItem,
  type GithubIssue,
  type GithubPr,
  type HandStudioStoriesResponse,
  isFactoryMode,
  type Project,
  type StudioDoc,
  type StudioHandoff,
  type StudioStoryProgress,
} from "@codefactory/contracts";
import { conflict, errorMessage } from "../errors";
import { TYPE_LABEL } from "../factory/classify";
import { FACTORY_LABEL } from "../factory/intake";
import { readInventory } from "./legacy-files";
import { type EpicLegacy, epicLegacy, legacyLines } from "./legacy-handoff";
import { allStories, mapStories } from "./stories";
import type { StudioService } from "./studio-service";
import { visionFile } from "./vision";

/**
 * Whether handing stories to the factory also raises them in a linked Jira project. Off: the
 * person chose to keep hand-off to the local factory only. The Jira code stays for when it's back.
 */
const RAISE_IN_JIRA = false;

/** What the hand-off needs from GitHub and the factory. */
export interface StudioFactoryPort {
  createIssue(
    projectId: string,
    req: { title: string; body: string; labels: string[] },
  ): Promise<{ number: number; url: string }>;
  /** The project's synced issues and pull requests, open and closed. */
  issues(projectId: string): GithubIssue[];
  prs(projectId: string): GithubPr[];
  /** The factory's work items, to link a story to the item and session that took it. */
  factoryItems(projectId: string): FactoryItem[];
  /** The project's Jira link (Code Factory's Jira sign-in), to raise each story there too. */
  jira?: StudioJiraPort;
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
): string {
  const { domain, capability, epic, story } = row;
  return [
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
    ...(legacy ? legacyLines(legacy) : []),
    "",
    "## Context",
    `- Capability: ${domain.name} › ${capability.name}`,
    `- Epic: ${epic.title}`,
    ...(epic.source.label ? [`- Source: ${epic.source.label}`] : []),
    ...(capability.gap ? [`- Gap (${capability.gap.impact} impact): ${capability.gap.line}`] : []),
    "",
    "_Handed to the factory from Code Factory's Product Studio._",
  ]
    .filter((l, i) => l !== "" || i > 0)
    .join("\n");
}

/** Where a handed story got to, from the issue, the pull requests that link it and the factory. */
export function storyProgress(
  number: number,
  inputs: { issues: GithubIssue[]; prs: GithubPr[]; items: FactoryItem[] },
): StudioStoryProgress {
  const prs = inputs.prs.filter((p) => p.linkedIssues.includes(number));
  const merged = prs.find((p) => p.state === "merged");
  const open = prs.find((p) => p.state === "open" || p.state === "draft");
  const issue = inputs.issues.find((i) => i.number === number);
  const item = inputs.items.find((i) => i.issue?.number === number);
  const pr = merged ?? open ?? null;
  const stage: StudioStoryProgress["stage"] = merged
    ? "merged"
    : open
      ? "pr_open"
      : item?.stage === "merged"
        ? "merged"
        : issue?.state === "closed"
          ? "closed"
          : "waiting";
  return {
    stage,
    pr: pr ? { number: pr.number, url: pr.url, state: pr.state } : null,
    factoryItemId: item?.id ?? null,
    sessionId: item?.builderSessionId ?? null,
  };
}

/**
 * Hand-off: each accepted story becomes a GitHub issue labelled for the factory, which takes it
 * in like any other labelled issue (nothing in the factory changes). When the project is linked
 * to Jira, the story is raised there too, under a Jira epic for its epic, with the issue's link. Where a story got to after
 * that is read from GitHub's synced state and the factory's items on every read, never stored.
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
    if (project.kind !== "github") {
      return {
        ready: false,
        reason:
          "Hand-off raises GitHub issues for the factory, and this project has no GitHub remote",
        note: null,
        jira: null,
      };
    }
    const intake = project.factoryIntake?.source;
    const note = !isFactoryMode(project.autonomyMode)
      ? "The factory is off for this project: the issues wait until you switch it to the software or dark factory."
      : intake && intake !== "github"
        ? `This project's factory takes its work from ${FACTORY_INTAKE_SOURCE_NAMES[intake]}, so it won't pick these issues up until its intake is GitHub issues.`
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
    issueUrl: string,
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
          "Raised from Code Factory's Product Studio.",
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
      description: `${body}\n\nGitHub issue for the factory: ${issueUrl}`,
      parentKey: parent.key,
    });
  }

  progress(projectId: string, doc: StudioDoc): Record<string, StudioStoryProgress> {
    const handed = allStories(doc).filter((r) => r.story.issue);
    if (!this.port || handed.length === 0) return {};
    const inputs = {
      issues: this.port.issues(projectId),
      prs: this.port.prs(projectId),
      items: this.port.factoryItems(projectId),
    };
    const out: Record<string, StudioStoryProgress> = {};
    for (const r of handed) {
      if (r.story.issue) out[r.story.id] = storyProgress(r.story.issue.number, inputs);
    }
    return out;
  }

  /** Raise an issue for each accepted story among `storyIds`, one at a time. */
  async hand(projectId: string, storyIds: string[]): Promise<HandStudioStoriesResponse> {
    const project = this.studio.deps.project(projectId);
    const status = this.status(project);
    if (!status.ready || !this.port) {
      throw conflict(status.reason ?? "Hand-off isn't available", "studio_handoff_unavailable");
    }
    const qualityBar = visionFile(project).qualityBar;
    const inventory = readInventory(project.path);
    const wanted = new Set(storyIds);
    const rows = allStories(this.studio.doc(projectId)).filter((r) => wanted.has(r.story.id));
    const handed: HandStudioStoriesResponse["handed"] = [];
    const failed: HandStudioStoriesResponse["failed"] = [];
    // Jira is a mirror: the first refusal stops it for this hand-off, and the issues still go.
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
        const issue = await this.port.createIssue(projectId, {
          title: row.story.title.slice(0, 256),
          body: issueBody(row, qualityBar, epicLegacy(row.epic.id, inventory)),
          labels: [FACTORY_LABEL, TYPE_LABEL.feature],
        });
        const at = this.studio.now().toISOString();
        this.studio.update(projectId, (doc) =>
          mapStories(doc, (s) =>
            s.id === row.story.id
              ? {
                  ...s,
                  status: "handed",
                  issue: { number: issue.number, url: issue.url },
                  handedAt: at,
                }
              : s,
          ),
        );
        let jiraKey: string | null = null;
        if (jira) {
          try {
            const raised = await this.raiseInJira(
              projectId,
              jira,
              row,
              issue.url,
              issueBody(row, qualityBar, epicLegacy(row.epic.id, inventory)),
            );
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
        handed.push({ storyId: row.story.id, number: issue.number, url: issue.url, jiraKey });
      } catch (error) {
        failed.push({ storyId: row.story.id, message: errorMessage(error) });
        this.studio.deps.log?.(`studio: handing ${row.story.id}: ${errorMessage(error)}`);
      }
    }
    return { view: this.studio.view(projectId), handed, failed, jiraError };
  }
}
