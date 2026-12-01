import {
  GUARD_BREAKER_STOPS,
  gateName,
  type InboxItem,
  isFactoryMode,
  type Project,
  type ProjectCheck,
} from "@codefactory/contracts";

/**
 * What the default-branch guard's two inbox items say (§10.1). In a factory mode they speak of
 * builders and of the breaker that holds new builds. In any other mode the guard only reads for
 * sessions a person started, nothing stops on it, and the items say that instead.
 */

interface GuardText {
  title: string;
  body: string;
  priority: InboxItem["priority"];
}

/** The item for a guard that can't run; `detail` says why. */
export function guardDownText(project: Project, detail: string): GuardText {
  const title = `Gates can't be checked on the default branch (${project.name})`;
  const lead = `CodeFactory couldn't check ${project.name}'s gates on the default branch: ${detail}.`;
  if (isFactoryMode(project.autonomyMode)) {
    return {
      title,
      priority: "high",
      body: `${lead} Until it can, a gate that already fails there is sent to builders as if it were theirs. After ${GUARD_BREAKER_STOPS} builds in a row stop on their gates this way, no new build starts. Fix the cause, or dismiss this to let builds start again.`,
    };
  }
  return {
    title,
    priority: "normal",
    body: `${lead} Until it can, a gate that already fails there is sent to a session as if it were the session's own. Nothing is held up by this. Fix the cause, or dismiss this.`,
  };
}

/** The item that names the gates failing on the default branch itself, at `head`. */
export function gateRedText(
  project: Project,
  red: readonly ProjectCheck[],
  head: string | null,
): Pick<GuardText, "title" | "body"> {
  const one = red.length === 1;
  const names = red.map((g) => `\`${gateName(g)}\``).join(", ");
  const title = `${one ? "A gate fails" : "Gates fail"} on the default branch (${project.name})`;
  const where = `${names} ${one ? "fails" : "fail"} on the default branch itself (${head?.slice(0, 7) ?? "its head"})`;
  if (isFactoryMode(project.autonomyMode)) {
    return {
      title,
      body: `${where}, so ${one ? "it isn't" : "they aren't"} sent to builders and ${one ? "fails" : "fail"} no work. Fix ${one ? "it" : "them"} there; this closes once ${one ? "it passes" : "they pass"}.`,
    };
  }
  return {
    title,
    body: `${where}, so ${one ? "it isn't" : "they aren't"} sent back to a session and ${one ? "doesn't" : "don't"} count as a session's failure. Fix ${one ? "it" : "them"} there. CodeFactory looks at the default branch again whenever a session's gates run and pass, and this closes once ${one ? "it passes" : "they pass"}; you can also dismiss it.`,
  };
}
