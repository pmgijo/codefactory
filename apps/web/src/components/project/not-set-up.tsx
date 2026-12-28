import type { Project } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { CircleDot, Factory, GitPullRequest, ShieldAlert, SquareKanban } from "lucide-react";
import { EmptyState } from "@/components/common/bits";
import { Button } from "@/components/ui/button";

const TEXT = {
  issues: {
    icon: <CircleDot />,
    title: "Not connected to GitHub",
    text: "Connect the project to a GitHub repository and its open issues show here, each ready to start work from.",
  },
  jira: {
    icon: <SquareKanban />,
    title: "No Jira space linked",
    text: "Link a Jira space and its open tasks show here, each ready to start work from.",
  },
  factory: {
    icon: <Factory />,
    title: "The factory isn't on for this project",
    text: "Switch the project to a factory mode and agents pick up its issues, build them and check them. Their work shows here.",
  },
  github: {
    icon: <GitPullRequest />,
    title: "Not connected to GitHub",
    text: "Connect the project to a GitHub repository and its pull requests show here.",
  },
  security: {
    icon: <ShieldAlert />,
    title: "No security scanner linked",
    text: "Link Snyk, Wiz or Sonar and their open findings show here, with a button to have an agent fix them.",
  },
} as const;

export type Connectable = keyof typeof TEXT;

/** Which of Work's tabs the project has nothing behind yet. */
export function notSetUp(
  project: Pick<Project, "kind" | "jira" | "security" | "sonar">,
  factory: boolean,
  tab: string,
): Connectable | null {
  if ((tab === "issues" || tab === "github") && project.kind !== "github") return tab;
  if (tab === "jira" && !project.jira) return tab;
  if (tab === "factory" && !factory) return tab;
  if (tab === "security" && !project.security && !project.sonar) return tab;
  return null;
}

/** A tab with nothing connected behind it: what it would show, and where to set it up. */
export function NotSetUp({ projectId, tab }: { projectId: string; tab: Connectable }) {
  const t = TEXT[tab];
  return (
    <div data-testid="not-set-up">
      <EmptyState
        icon={t.icon}
        title={t.title}
        className="py-16"
        action={
          <Button size="sm" asChild>
            <Link to="/projects/$projectId" params={{ projectId }} search={{ tab: "settings" }}>
              Set it up in Settings
            </Link>
          </Button>
        }
      >
        {t.text}
      </EmptyState>
    </div>
  );
}
