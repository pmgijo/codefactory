import { ApplyGatesResponse, GroundTruthResponse } from "@codefactory/contracts";
import type { Fetcher } from "./http";

/**
 * `/api/projects/:id/ground-truth`: what CodeFactory read about the project's codebase, the gates
 * it proposes and the agent survey whose documents wait as context drafts (§12.8).
 */
export interface GroundTruthApi {
  /** The last scan, its proposal and the survey. A project never scanned is scanned first. */
  view(projectId: string): Promise<GroundTruthResponse>;
  /** Scan again now. */
  scan(projectId: string): Promise<GroundTruthResponse>;
  /**
   * Write the chosen proposed gates into `.codefactory/project.json`. 400 `gate_not_proposed`,
   * `project_config_invalid`.
   */
  apply(projectId: string, gateIds: string[]): Promise<ApplyGatesResponse>;
  /** Add globs to the project's protected paths. */
  protectPaths(projectId: string, globs: string[]): Promise<GroundTruthResponse>;
  /** Scan again and start the survey. 409 `survey_running`, `survey_no_provider`. */
  survey(projectId: string, provider?: string): Promise<GroundTruthResponse>;
  /** Stop a running survey; the drafts it handed in stay. */
  stopSurvey(projectId: string): Promise<GroundTruthResponse>;
}

const enc = encodeURIComponent;

export function httpGroundTruthApi(http: Fetcher): GroundTruthApi {
  const { get, post } = http;
  const base = (id: string) => `/projects/${enc(id)}/ground-truth`;
  const view = (v: unknown) => GroundTruthResponse.parse(v);
  return {
    view: (id) => get(base(id), view),
    scan: (id) => post(`${base(id)}/scan`, {}, view),
    apply: (id, gateIds) =>
      post(`${base(id)}/apply`, { gateIds }, (v) => ApplyGatesResponse.parse(v)),
    protectPaths: (id, globs) => post(`${base(id)}/protected-paths`, { globs }, view),
    survey: (id, provider) => post(`${base(id)}/survey`, provider ? { provider } : {}, view),
    stopSurvey: (id) => post(`${base(id)}/survey/stop`, {}, view),
  };
}
