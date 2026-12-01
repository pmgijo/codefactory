import type {
  GitHubRepo,
  GithubReview,
  PrMergeMethod,
  PrViewerAccess,
  SubmitPrReviewRequest,
} from "@codefactory/contracts";
import type { GithubClient } from "./client";
import { authorAssociation } from "./graphql";

/**
 * A person's review of a pull request, and what they may do with it (`POST /api/prs/:id/reviews`,
 * `GithubPrDetails.viewer`). The review is sent as the GitHub account CodeFactory uses, which is
 * the person's own; what it may do is read from GitHub: its permission on the repository and the
 * repository's merge settings, so the view offers only what would work.
 */

/** The repository's side of the access: the account's permission and the merge methods on. */
export interface RepoAccess {
  /** Write access or more (push, maintain, admin): it may merge. */
  canWrite: boolean;
  mergeMethods: PrMergeMethod[];
}

/** Read the account's permission and the repository's merge settings. */
export async function readRepoAccess(client: GithubClient, repo: GitHubRepo): Promise<RepoAccess> {
  const data = await client.run(
    async (o) => (await o.rest.repos.get({ owner: repo.owner, repo: repo.repo })).data,
  );
  const p = data.permissions;
  const methods: PrMergeMethod[] = [];
  // GitHub leaves a setting out when the account can't see it: it is on by default.
  if (data.allow_squash_merge !== false) methods.push("squash");
  if (data.allow_merge_commit !== false) methods.push("merge");
  if (data.allow_rebase_merge !== false) methods.push("rebase");
  return {
    canWrite: Boolean(p && (p.push || p.maintain || p.admin)),
    mergeMethods: methods,
  };
}

/** What the person may do with a pull request opened by `author`. Pure, so it is tested. */
export function viewerAccess(
  login: string | null,
  author: string | null,
  access: RepoAccess | null,
): PrViewerAccess {
  const own = Boolean(login && author && login.toLowerCase() === author.toLowerCase());
  const canMerge = access?.canWrite ?? false;
  const notes: string[] = [];
  if (access === null) notes.push("CodeFactory couldn't read your access to this repository");
  else if (!canMerge) notes.push("Your GitHub account can't merge in this repository");
  else if (access.mergeMethods.length === 0) notes.push("The repository allows no merge method");
  if (own) notes.push("GitHub doesn't let you approve your own pull request");
  return {
    login,
    canMerge: canMerge && (access?.mergeMethods.length ?? 0) > 0,
    mergeMethods: access?.mergeMethods ?? [],
    canReview: !own,
    note: notes.length > 0 ? `${notes.join(". ")}.` : null,
  };
}

const EVENT = {
  approve: "APPROVE",
  request_changes: "REQUEST_CHANGES",
  comment: "COMMENT",
} as const;

const STATE: Record<string, GithubReview["state"]> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes_requested",
  COMMENTED: "commented",
  DISMISSED: "dismissed",
  PENDING: "pending",
};

/** Send the review to GitHub; the review as GitHub recorded it. */
export async function submitReview(
  client: GithubClient,
  repo: GitHubRepo,
  number: number,
  req: SubmitPrReviewRequest,
): Promise<GithubReview> {
  const data = await client.run(
    async (o) =>
      (
        await o.rest.pulls.createReview({
          owner: repo.owner,
          repo: repo.repo,
          pull_number: number,
          event: EVENT[req.event],
          ...(req.body ? { body: req.body } : {}),
        })
      ).data,
  );
  return {
    id: String(data.id),
    author: data.user?.login ?? null,
    authorAssociation: authorAssociation(data.author_association),
    state: STATE[data.state] ?? "commented",
    body: data.body ?? "",
    submittedAt: data.submitted_at ?? null,
    url: data.html_url ?? null,
  };
}

const TTL_MS = 5 * 60_000;

/**
 * The account's login and each repository's access, remembered for a few minutes so opening a
 * pull request doesn't ask GitHub twice more each time. A failed read is remembered briefly.
 */
export class ViewerAccessReader {
  private login: { value: string | null; at: number } | null = null;
  private repos = new Map<string, { access: RepoAccess | null; at: number }>();

  constructor(
    private readonly client: GithubClient,
    private readonly readLogin: () => Promise<string | null>,
    private readonly now: () => number = Date.now,
  ) {}

  private async currentLogin(): Promise<string | null> {
    const t = this.now();
    if (this.login && t - this.login.at < TTL_MS) return this.login.value;
    const value = await this.readLogin().catch(() => null);
    this.login = { value, at: value ? t : t - TTL_MS + 30_000 };
    return value;
  }

  private async access(repo: GitHubRepo): Promise<RepoAccess | null> {
    const key = `${repo.owner}/${repo.repo}`.toLowerCase();
    const t = this.now();
    const hit = this.repos.get(key);
    if (hit && t - hit.at < TTL_MS) return hit.access;
    const access = await readRepoAccess(this.client, repo).catch(() => null);
    this.repos.set(key, { access, at: access ? t : t - TTL_MS + 30_000 });
    return access;
  }

  /** What the person may do with a pull request opened by `author`. */
  async forPr(repo: GitHubRepo, author: string | null): Promise<PrViewerAccess> {
    const [login, access] = await Promise.all([this.currentLogin(), this.access(repo)]);
    return viewerAccess(login, author, access);
  }
}
