import {
  type AddBriefSourceRequest,
  BriefIssuePreview,
  BriefSourceText,
  BriefSummary,
  type BriefView,
  type CreateBriefIssuesRequest,
  CreateBriefIssuesResponse,
  type DraftBriefRequest,
  RequirementsBrief,
  type UpdateRequirementRequest,
  type UpdateWorkItemRequest,
} from "@codefactory/contracts";
import { z } from "zod";
import type { Fetcher } from "./http";

/**
 * `/api/projects/:id/requirements`: a project's requirements briefs (§12.9). Every change answers
 * with the brief's whole view.
 */
export interface RequirementsApi {
  list(projectId: string): Promise<BriefSummary[]>;
  create(projectId: string, title: string): Promise<RequirementsBrief>;
  view(projectId: string, briefId: string): Promise<BriefView>;
  rename(projectId: string, briefId: string, title: string): Promise<BriefView>;
  archive(projectId: string, briefId: string): Promise<void>;
  /** 400 `brief_link_internal`, `brief_link_signin`, `brief_source_unreadable`; 409 duplicate. */
  addSource(projectId: string, briefId: string, req: AddBriefSourceRequest): Promise<BriefView>;
  sourceText(projectId: string, briefId: string, sourceId: string): Promise<BriefSourceText>;
  removeSource(projectId: string, briefId: string, sourceId: string): Promise<BriefView>;
  /** Start the analyst, or ask it for a new draft. */
  draft(projectId: string, briefId: string, req: DraftBriefRequest): Promise<BriefView>;
  message(projectId: string, briefId: string, text: string): Promise<BriefView>;
  updateRequirement(
    projectId: string,
    briefId: string,
    reqId: string,
    req: UpdateRequirementRequest,
  ): Promise<BriefView>;
  acceptAll(projectId: string, briefId: string): Promise<BriefView>;
  answer(
    projectId: string,
    briefId: string,
    questionId: string,
    answer: string | null,
  ): Promise<BriefView>;
  /** 409 `brief_blocked` with what to settle. */
  approve(projectId: string, briefId: string): Promise<BriefView>;
  breakdown(projectId: string, briefId: string, note?: string): Promise<BriefView>;
  updateItem(
    projectId: string,
    briefId: string,
    itemId: string,
    req: UpdateWorkItemRequest,
  ): Promise<BriefView>;
  removeItem(projectId: string, briefId: string, itemId: string): Promise<BriefView>;
  previewIssues(
    projectId: string,
    briefId: string,
    req: CreateBriefIssuesRequest,
  ): Promise<BriefIssuePreview[]>;
  createIssues(
    projectId: string,
    briefId: string,
    req: CreateBriefIssuesRequest,
  ): Promise<CreateBriefIssuesResponse>;
}

const enc = encodeURIComponent;
// The view's brief is the contract's; the rest is plain data the server built.
const asView = (v: unknown) => {
  const view = v as BriefView;
  return { ...view, brief: RequirementsBrief.parse(view.brief) };
};

export function httpRequirementsApi(http: Fetcher): RequirementsApi {
  const { get, post, call } = http;
  const base = (id: string) => `/projects/${enc(id)}/requirements`;
  const at = (id: string, b: string) => `${base(id)}/${enc(b)}`;
  return {
    list: (id) => get(base(id), (v) => z.array(BriefSummary).parse(v)),
    create: (id, title) => post(base(id), { title }, (v) => RequirementsBrief.parse(v)),
    view: (id, b) => get(at(id, b), asView),
    rename: (id, b, title) => call("PUT", at(id, b), { title }, asView),
    archive: (id, b) => call("DELETE", at(id, b)),
    addSource: (id, b, req) => post(`${at(id, b)}/sources`, req, asView),
    sourceText: (id, b, s) =>
      get(`${at(id, b)}/sources/${enc(s)}`, (v) => BriefSourceText.parse(v)),
    removeSource: (id, b, s) => call("DELETE", `${at(id, b)}/sources/${enc(s)}`, undefined, asView),
    draft: (id, b, req) => post(`${at(id, b)}/draft`, req, asView),
    message: (id, b, text) => post(`${at(id, b)}/message`, { text }, asView),
    updateRequirement: (id, b, r, req) =>
      call("PUT", `${at(id, b)}/requirements/${enc(r)}`, req, asView),
    acceptAll: (id, b) => post(`${at(id, b)}/accept-all`, {}, asView),
    answer: (id, b, q, answer) =>
      call("PUT", `${at(id, b)}/questions/${enc(q)}`, { answer }, asView),
    approve: (id, b) => post(`${at(id, b)}/approve`, {}, asView),
    breakdown: (id, b, note) => post(`${at(id, b)}/breakdown`, note ? { note } : {}, asView),
    updateItem: (id, b, i, req) => call("PUT", `${at(id, b)}/items/${enc(i)}`, req, asView),
    removeItem: (id, b, i) => call("DELETE", `${at(id, b)}/items/${enc(i)}`, undefined, asView),
    previewIssues: (id, b, req) =>
      post(`${at(id, b)}/issues/preview`, req, (v) => z.array(BriefIssuePreview).parse(v)),
    createIssues: (id, b, req) =>
      post(`${at(id, b)}/issues`, req, (v) => CreateBriefIssuesResponse.parse(v)),
  };
}
