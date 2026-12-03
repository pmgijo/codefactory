import { SonarConnection, SonarDetectResponse, SonarReport } from "@codefactory/contracts";
import type { Fetcher } from "./http";

/**
 * Sonar (`docs/sonar.md`): whether CodeFactory can reach the Sonar server, a pull request's
 * quality gate details, and the keys found in a project's files. The address is a setting
 * (`settings.sonar`), the token a keychain secret, and a project links its keys through
 * `updateProject({ sonar })`.
 */
export interface SonarApi {
  /** Whether the address and token work, who the token is and the server's version. */
  status(): Promise<SonarConnection>;
  /** Sonar's details for pull request `number`; `fresh` reads them again now. */
  report(projectId: string, number: number, fresh?: boolean): Promise<SonarReport>;
  /** The Sonar project keys found in the project's repository files. */
  detect(projectId: string): Promise<SonarDetectResponse>;
}

const enc = encodeURIComponent;

export function httpSonarApi(http: Fetcher): SonarApi {
  const { get, post } = http;
  return {
    status: () => get("/sonar", (v) => SonarConnection.parse(v)),
    report: (id, number, fresh) =>
      get(`/projects/${enc(id)}/sonar/pr/${number}${fresh ? "?fresh=1" : ""}`, (v) =>
        SonarReport.parse(v),
      ),
    detect: (id) =>
      post(`/projects/${enc(id)}/sonar/detect`, {}, (v) => SonarDetectResponse.parse(v)),
  };
}
