import { useQuery } from "@tanstack/react-query";
import { useClient } from "./api";
import { useProject } from "./queries";

/**
 * How many pull requests a project has open, for its Overview. The same query as the GitHub tab
 * (`["github", "prs", id, "open"]`), so the two share one request. `null` until it is known, and
 * for a project that isn't on GitHub.
 */
export function useOpenPrCount(projectId: string): number | null {
  const client = useClient();
  const project = useProject(projectId);
  const github = project?.kind === "github";
  const prs = useQuery({
    queryKey: ["github", "prs", projectId, "open"],
    queryFn: () => client.github.prs(projectId, "open"),
    enabled: github,
  });
  return github && prs.data ? prs.data.prs.length : null;
}
