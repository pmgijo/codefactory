import type {
  BriefIssueLink,
  BriefIssuePreview,
  BriefView,
  CreateBriefIssuesRequest,
  CreateBriefIssuesResponse,
  CreateGithubIssueRequest,
  GithubIssue,
  GithubPr,
  JiraTask,
  Project,
  RequirementsBrief,
  UpdateWorkItemRequest,
} from "@codefactory/contracts";
import { badRequest, conflict, errorMessage, notFound } from "../errors";
import type { BriefService } from "./brief-service";
import { issuePreview } from "./doc";
import { briefProgress } from "./progress";
import { breakdownMessage } from "./prompts";
import { briefFindings } from "./quality";

export interface BriefWorkDeps {
  briefs: BriefService;
  projects: { get(id: string): Project };
  github: {
    createIssue(projectId: string, req: CreateGithubIssueRequest): Promise<GithubIssue>;
    issues(projectId: string): GithubIssue[];
    prs(projectId: string): GithubPr[];
  };
  jira: {
    createIssue(
      projectId: string,
      issue: { type: string; summary: string; description: string; parentKey?: string | null },
    ): Promise<{ key: string; url: string }>;
    tasks(projectId: string): JiraTask[];
  };
  now: () => Date;
  log?: (message: string) => void;
}

/**
 * After approval (§12.9): the analyst's work breakdown, the person's edits to it, the issues it
 * becomes on GitHub or in Jira (always previewed first; nothing is sent without the person's
 * click), and the progress read back from them.
 */
export class BriefWork {
  constructor(private readonly deps: BriefWorkDeps) {}

  /** The brief with its findings, analyst, progress and where issues can go. */
  view(projectId: string, briefId: string): BriefView {
    const brief = this.deps.briefs.get(projectId, briefId);
    const project = this.deps.projects.get(projectId);
    const github = project.kind === "github";
    const jira = project.jira ?? null;
    const progress = briefProgress(brief, {
      githubIssues: github && brief.workItems.length ? this.deps.github.issues(projectId) : [],
      githubPrs: github && brief.workItems.length ? this.deps.github.prs(projectId) : [],
      jiraTasks: jira ? this.deps.jira.tasks(projectId) : [],
      jiraComplete: jira !== null && jira.jql === null,
    });
    return {
      brief,
      findings: briefFindings(brief),
      ...this.deps.briefs.analyst(brief),
      progress,
      targets: { github, jira: jira ? `${jira.projectKey} on ${jira.site}` : null },
    };
  }

  /** Ask the analyst for the work breakdown of the approved requirements. */
  async breakdown(projectId: string, briefId: string, note?: string): Promise<RequirementsBrief> {
    const brief = this.deps.briefs.get(projectId, briefId);
    if (!brief.approval) throw conflict("Approve the requirements first", "brief_not_approved");
    if (!brief.sessionId) throw conflict("This brief has no analyst", "brief_no_analyst");
    await this.deps.briefs.send(brief.sessionId, breakdownMessage(brief, note), "codefactory");
    return brief;
  }

  updateItem(
    projectId: string,
    briefId: string,
    itemId: string,
    req: UpdateWorkItemRequest,
  ): RequirementsBrief {
    const brief = this.deps.briefs.get(projectId, briefId);
    const item = brief.workItems.find((w) => w.id === itemId);
    if (!item) throw notFound(`No work item ${itemId}`, "brief_item_not_found");
    if (item.issues.length) {
      throw conflict("That item is already an issue: change the issue itself", "brief_item_raised");
    }
    const workItems = brief.workItems.map((w) => (w.id === itemId ? { ...w, ...req } : w));
    return this.deps.briefs.save({ ...brief, workItems });
  }

  removeItem(projectId: string, briefId: string, itemId: string): RequirementsBrief {
    const brief = this.deps.briefs.get(projectId, briefId);
    const item = brief.workItems.find((w) => w.id === itemId);
    if (!item) throw notFound(`No work item ${itemId}`, "brief_item_not_found");
    if (item.issues.length) throw conflict("That item is already an issue", "brief_item_raised");
    return this.deps.briefs.save({
      ...brief,
      workItems: brief.workItems.filter((w) => w.id !== itemId),
    });
  }

  /** Exactly what would be sent for these items, in the order they'd be created. */
  preview(projectId: string, briefId: string, req: CreateBriefIssuesRequest): BriefIssuePreview[] {
    const brief = this.deps.briefs.get(projectId, briefId);
    return this.ordered(brief, req).map((item) =>
      issuePreview(brief, item, req.target, {
        issueType: req.issueType,
        parentKey: this.parentKey(brief, item.parentId),
      }),
    );
  }

  /**
   * Create the issues, epics first so stories can sit under them in Jira. Each created issue is
   * saved on its item at once, so a failure part-way loses nothing and a retry skips what exists.
   */
  async createIssues(
    projectId: string,
    briefId: string,
    req: CreateBriefIssuesRequest,
  ): Promise<CreateBriefIssuesResponse> {
    const project = this.deps.projects.get(projectId);
    if (req.target === "github" && project.kind !== "github") {
      throw badRequest("This project has no GitHub repository", "not_a_github_project");
    }
    if (req.target === "jira" && !project.jira) {
      throw badRequest("Link the project to Jira in its settings first", "jira_not_linked");
    }
    const first = this.deps.briefs.get(projectId, briefId);
    if (!first.approval) throw conflict("Approve the requirements first", "brief_not_approved");
    const created: CreateBriefIssuesResponse["created"] = [];
    const failed: CreateBriefIssuesResponse["failed"] = [];
    for (const item of this.ordered(first, req)) {
      const brief = this.deps.briefs.get(projectId, briefId);
      const current = brief.workItems.find((w) => w.id === item.id);
      if (!current || current.issues.some((i) => i.target === req.target)) continue;
      const preview = issuePreview(brief, current, req.target, {
        issueType: req.issueType,
        parentKey: this.parentKey(brief, current.parentId),
      });
      try {
        const link = await this.raise(projectId, preview);
        created.push({ itemId: item.id, key: link.key, url: link.url });
        const latest = this.deps.briefs.get(projectId, briefId);
        this.deps.briefs.save({
          ...latest,
          workItems: latest.workItems.map((w) =>
            w.id === item.id ? { ...w, issues: [...w.issues, link] } : w,
          ),
        });
      } catch (error) {
        failed.push({ itemId: item.id, message: errorMessage(error) });
        this.deps.log?.(`requirements: raising ${item.id}: ${errorMessage(error)}`);
      }
    }
    return { created, failed };
  }

  private async raise(projectId: string, p: BriefIssuePreview): Promise<BriefIssueLink> {
    const createdAt = this.deps.now().toISOString();
    if (p.target === "github") {
      const issue = await this.deps.github.createIssue(projectId, {
        title: p.title,
        body: p.body,
        labels: [],
      });
      return { target: "github", key: `#${issue.number}`, url: issue.url, createdAt };
    }
    const issue = await this.deps.jira.createIssue(projectId, {
      type: p.type,
      summary: p.title,
      description: p.body,
      parentKey: p.parentKey,
    });
    return { target: "jira", key: issue.key, url: issue.url, createdAt };
  }

  /** The chosen items, epics first, then the rest in the analyst's order. */
  private ordered(brief: RequirementsBrief, req: CreateBriefIssuesRequest) {
    const wanted = new Set(req.itemIds);
    const items = brief.workItems.filter((w) => wanted.has(w.id));
    const missing = req.itemIds.filter((id) => !brief.workItems.some((w) => w.id === id));
    if (missing.length)
      throw notFound(`No work item ${missing.join(", ")}`, "brief_item_not_found");
    return [...items.filter((i) => i.kind === "epic"), ...items.filter((i) => i.kind !== "epic")];
  }

  /** The Jira key of an item's epic, once that epic is raised in Jira. */
  private parentKey(brief: RequirementsBrief, parentId: string | undefined): string | null {
    if (!parentId) return null;
    const parent = brief.workItems.find((w) => w.id === parentId);
    return parent?.issues.find((i) => i.target === "jira")?.key ?? null;
  }
}
