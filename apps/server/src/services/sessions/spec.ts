import {
  mayHandInSpec,
  type SendMessageRequest,
  type Session,
  type SessionSpec,
  type SessionSpecDecision,
  type SessionSpecSubmission,
  specBrief,
  WAITING_SPEC,
} from "@codefactory/contracts";
import { conflict } from "../errors";
import type { SessionRepo } from "./repo";

/**
 * Spec first (`session-spec.ts`, §16.4): the agent hands its spec in with `submit_spec`, the
 * person edits and approves it (or asks for changes) in the session, and the agent is told what
 * was decided. Until it is approved the session's pull request is refused (`create_pull_request`).
 */

export interface SessionSpecDeps {
  repo: Pick<SessionRepo, "get" | "update">;
  /** Send the agent a message, queued behind a running turn. */
  send: (sessionId: string, req: SendMessageRequest) => Promise<unknown>;
  now?: () => Date;
}

const stamp = (deps: SessionSpecDeps) => (deps.now?.() ?? new Date()).toISOString();

function specOf(session: Session): SessionSpec {
  if (!session.spec) throw conflict("Spec first isn't on for this session", "spec_not_asked");
  return session.spec;
}

/** The agent hands in (or revises) its spec; it waits for the person afterwards. */
export function submitSpec(
  deps: SessionSpecDeps,
  sessionId: string,
  submission: SessionSpecSubmission,
): SessionSpec {
  const session = deps.repo.get(sessionId);
  if (session.autonomy === "unattended") {
    throw conflict("Unattended sessions cannot submit a spec for user approval", "unattended_spec");
  }
  // A session the person started may hand one in unasked: it then waits for their approval.
  if (!session.spec && !mayHandInSpec(session)) {
    throw conflict("Only a session a person started can hand in a spec", "spec_not_asked");
  }
  const current = session.spec ?? WAITING_SPEC;
  if (current.state === "approved") {
    throw conflict("The spec is already approved: build to it", "spec_approved");
  }
  const next: SessionSpec = {
    ...current,
    state: "proposed",
    text: submission.spec,
    criteria: submission.acceptanceCriteria,
    version: current.version + 1,
    editedByUser: false,
    feedback: null,
    updatedAt: stamp(deps),
  };
  deps.repo.update(sessionId, (s) => ({ ...s, spec: next }));
  return next;
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The person's decision on the version they read. Approving takes the text and criteria as they
 * edited them and tells the agent to build to that; asking for changes sends their note.
 */
export async function decideSpec(
  deps: SessionSpecDeps,
  sessionId: string,
  decision: SessionSpecDecision,
): Promise<SessionSpec> {
  const current = specOf(deps.repo.get(sessionId));
  if (current.state !== "proposed") {
    throw conflict("There is no spec waiting for a decision", "spec_not_proposed");
  }
  if (decision.version !== current.version) {
    throw conflict("The spec changed since it was shown: read it again", "spec_changed");
  }
  const at = stamp(deps);
  if (decision.decision === "approve") {
    const edited = decision.text !== current.text || !same(decision.criteria, current.criteria);
    const next: SessionSpec = {
      ...current,
      state: "approved",
      text: decision.text,
      criteria: decision.criteria,
      editedByUser: edited,
      feedback: null,
      updatedAt: at,
      approvedAt: at,
    };
    deps.repo.update(sessionId, (s) => ({ ...s, spec: next }));
    const intro = edited
      ? "The user approved your spec with their edits. Build to it as it stands here, not to your draft:"
      : "The user approved your spec. Build to it:";
    await deps.send(sessionId, {
      input: { text: `${intro}\n\n${specBrief(next)}`, attachments: [] },
      whenBusy: "queue",
    });
    return next;
  }
  const next: SessionSpec = {
    ...current,
    state: "changes_requested",
    feedback: decision.feedback,
    updatedAt: at,
  };
  deps.repo.update(sessionId, (s) => ({ ...s, spec: next }));
  await deps.send(sessionId, {
    input: {
      text: `The user asked for changes to your spec:\n\n${decision.feedback}\n\nRevise it and hand it in again with submit_spec. Don't change any code yet.`,
      attachments: [],
    },
    whenBusy: "queue",
  });
  return next;
}
