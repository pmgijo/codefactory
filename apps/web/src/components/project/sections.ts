/** The pages of a project. */
export type ProjectSection =
  /** Where the project stands: the landing page. */
  | "overview"
  /** The Assistant's own page: no tab is open, and the chat is the page. */
  | "assistant"
  /** GitHub issues. */
  | "issues"
  | "requirements"
  /** Product Studio, when the server switched it on. */
  | "studio"
  | "factory"
  | "sessions"
  | "github"
  | "jira"
  | "security"
  | "automations"
  | "context"
  | "vision"
  | "settings";

/** The two engineering entries of the left panel, each one page with tabs. */
export type ProjectGroup = "work" | "setup";

const GROUP: Partial<Record<ProjectSection, ProjectGroup>> = {
  issues: "work",
  jira: "work",
  requirements: "work",
  sessions: "work",
  factory: "work",
  github: "work",
  security: "work",
  automations: "work",
  context: "setup",
  vision: "setup",
  settings: "setup",
};

export const groupOf = (section: ProjectSection): ProjectGroup | null => GROUP[section] ?? null;

/** The page Work opens on: the factory where one runs, else the sessions. */
export const workHome = (factory: boolean) => (factory ? "factory" : "sessions");

/** The page an address inside a project shows; null for one outside these (a new session). */
export function sectionAt(
  path: string,
  base: string,
  search: { tab?: string; archived?: boolean },
  factory: boolean,
): ProjectSection | null {
  if (path === base) {
    if (search.archived) return "sessions";
    if (search.tab === "activity") return workHome(factory);
    return (search.tab as ProjectSection | undefined) ?? "overview";
  }
  const page = path.startsWith(`${base}/`) ? path.slice(base.length + 1).split("/")[0] : "";
  switch (page) {
    case "requirements":
    case "factory":
    case "automations":
    case "context":
    case "vision":
    case "studio":
      return page;
    case "ground-truth":
      return "context";
    case "pm":
      return "assistant";
    default:
      return null;
  }
}
