import type { Session, SessionClarify } from "@codefactory/contracts";

/**
 * What a session's Clarify step read (gated flows §16.5): where it started, its first question to
 * you and how it stands, and whether code changed first. Only recorded facts: the session's issue,
 * its question cards and its file edits, never what the agent wrote.
 */

function questionLine(clarify: SessionClarify, hasPr: boolean): string {
  const q = clarify.question;
  if (!q) {
    return clarify.changedFirst || hasPr
      ? "The agent changed code without asking you a question first."
      : "The agent hasn't asked you a question or changed code yet.";
  }
  switch (q.status) {
    case "in_progress":
      return q.changedAfter || hasPr
        ? "It asked you a question before changing code, and went on building while it was open."
        : "It asked you a question before changing code; it waits for your answer in the session.";
    case "completed":
      return q.decidedBy === "pm"
        ? "It asked a question before changing code; the project manager answered it."
        : "It asked you a question before changing code, and you answered it.";
    default:
      return "It asked a question before changing code, and the question was withdrawn.";
  }
}

export function SessionClarifyDetail({
  session,
  clarify,
}: {
  session: Pick<Session, "issue" | "pr">;
  clarify: SessionClarify;
}) {
  return (
    <div className="space-y-2 text-2xs" data-testid="session-clarify-detail">
      {session.issue && (
        <p>
          <span className="font-medium">Started from issue #{session.issue.number}</span>
          {session.issue.title && (
            <span className="text-muted-foreground"> · {session.issue.title}</span>
          )}
        </p>
      )}
      <p data-testid="session-clarify-question">{questionLine(clarify, Boolean(session.pr))}</p>
      <p className="border-t border-border pt-2 text-muted-foreground">
        A session from an issue is asked to clarify a feature with you before it builds. The step
        reads its question cards and file edits; a bug fix or a mechanical change may rightly skip
        it.
      </p>
    </div>
  );
}
