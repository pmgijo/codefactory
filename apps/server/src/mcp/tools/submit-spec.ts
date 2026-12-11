import { mayHandInSpec, SessionSpecSubmission } from "@codefactory/contracts";
import { submitSpec } from "../../services/sessions/spec";
import { defineTool } from "../define";

/**
 * `submit_spec` (Spec first, §16.4): the agent hands in its spec and acceptance criteria before
 * it changes any code, for the person to read, edit and approve in the session.
 */
export const submitSpecTool = defineTool({
  name: "submit_spec",
  description:
    "Hand in what you will build before changing any code, for the user to read, edit and approve: they get Approve, Edit and Request changes in the session. Use it in a session started with Spec first, and whenever you would otherwise write a spec, design or plan in chat and ask the user to approve it: never ask for approval of a spec in a chat message. Once handed in, the pull request waits for the approval. `spec`: Markdown, short and structured: a one-line summary, then ## sections such as What changes, Behaviour, Edge cases, Out of scope. `acceptanceCriteria`: each one a single testable statement of done. After the call, end your turn and wait: the user's approval (possibly with their edits) or their requested changes arrive as your next message. Build only to the approved version.",
  roles: ["agent"],
  scope: "session",
  // Listed to a session started with Spec first and to any agent session a person started
  // (`mayHandInSpec`); sessions with nobody there to approve never see it.
  isAvailable: (services, caller) => {
    const session = caller?.sessionId
      ? services.sessionRepo.find(caller.sessionId)?.session
      : undefined;
    return Boolean(session && session.autonomy !== "unattended" && mayHandInSpec(session));
  },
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
