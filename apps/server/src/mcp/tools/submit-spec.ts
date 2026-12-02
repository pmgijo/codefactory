import { SessionSpecSubmission } from "@codefactory/contracts";
import { submitSpec } from "../../services/sessions/spec";
import { defineTool } from "../define";

/**
 * `submit_spec` (Spec first, §16.4): the agent hands in its spec and acceptance criteria before
 * it changes any code, for the person to read, edit and approve in the session.
 */
export const submitSpecTool = defineTool({
  name: "submit_spec",
  description:
    "Spec first: hand in what you will build before changing any code, for the user to read, edit and approve. Only for a session started with Spec first (the call is refused otherwise). `spec`: Markdown, short and structured: a one-line summary, then ## sections such as What changes, Behaviour, Edge cases, Out of scope. `acceptanceCriteria`: each one a single testable statement of done. After the call, end your turn and wait: the user's approval (possibly with their edits) or their requested changes arrive as your next message. Build only to the approved version.",
  roles: ["agent"],
  scope: "session",
  // Listed only to a session started with Spec first, so other agents never see it.
  isAvailable: (services, caller) =>
    Boolean(caller?.sessionId && services.sessionRepo.find(caller.sessionId)?.session.spec),
  input: SessionSpecSubmission,
  handler: async (input, { services, sessionId }) => {
    submitSpec(
      { repo: services.sessionRepo, send: (id, req) => services.sessions.send(id, req) },
      sessionId,
      input,
    );
    return "Spec handed in. End your turn now and don't change any code: the user reads it, may edit it, and approves it or asks for changes. Their decision arrives as your next message.";
  },
});
