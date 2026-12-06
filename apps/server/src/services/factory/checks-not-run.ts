import type { Octokit } from "@octokit/rest";

/**
 * How GitHub explains a job it never started (billing, a spending limit, a disabled account):
 * the check run is concluded `failure` with an annotation that starts with this.
 */
const NOT_STARTED = /^the job was not started\b/i;

/** Most failed check runs whose annotations are read on one look at a commit. */
const MAX_READ = 10;

interface RunRef {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  output?: { annotations_count?: number | null } | null;
}

/** True when an annotation says GitHub never started the job. */
export function isNotStartedMessage(message: string | null | undefined): boolean {
  return NOT_STARTED.test((message ?? "").trim());
}

/**
 * Names of the failed check runs GitHub never started: every annotation on the run says so.
 * A run whose annotations can't be read counts as a real failure.
 */
export async function notStartedRuns(
  o: Octokit,
  repo: { owner: string; repo: string },
  runs: ReadonlyArray<RunRef>,
): Promise<string[]> {
  const failed = runs
    .filter(
      (r) =>
        r.status === "completed" &&
        r.conclusion === "failure" &&
        (r.output?.annotations_count ?? 0) > 0,
    )
    .slice(0, MAX_READ);
  const read = await Promise.all(
    failed.map(async (r) => {
      try {
        const { data } = await o.rest.checks.listAnnotations({
          owner: repo.owner,
          repo: repo.repo,
          check_run_id: r.id,
          per_page: 50,
        });
        return data.length > 0 && data.every((a) => isNotStartedMessage(a.message)) ? r.name : null;
      } catch {
        return null;
      }
    }),
  );
  return read.filter((n): n is string => n !== null);
}
