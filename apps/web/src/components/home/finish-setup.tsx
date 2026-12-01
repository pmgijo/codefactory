import { Link } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useState } from "react";
import type { SetupProgress } from "@/lib/first-run";

const DISMISSED_KEY = "codefactory.home.finishSetupDismissed";

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

function saveDismissed(): void {
  try {
    window.localStorage.setItem(DISMISSED_KEY, "1");
  } catch {
    // Not saved: the line comes back after a reload.
  }
}

/**
 * One quiet line on Home once a project exists but no agent can run or GitHub isn't connected
 * (§13). Dismissed for good in this browser; the checks themselves stay live.
 */
export function FinishSetup({ progress }: { progress: SetupProgress }) {
  const [dismissed, setDismissed] = useState(readDismissed);
  const { agents, github } = progress;
  const noAgents = agents.checked && agents.runnerConnected && !agents.done;
  const noGithub = github !== null && !github.connected;
  if (dismissed || (!noAgents && !noGithub)) return null;
  const link = "text-primary hover:underline";
  return (
    <p
      className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-2xs text-muted-foreground"
      data-testid="home-finish-setup"
    >
      <span>Finish setting up:</span>
      {noAgents && (
        <Link to="/setup" className={link}>
          no agent can run yet
        </Link>
      )}
      {noAgents && noGithub && <span aria-hidden>·</span>}
      {noGithub && (
        <Link to="/settings/$section" params={{ section: "github" }} className={link}>
          connect GitHub
        </Link>
      )}
      <button
        type="button"
        aria-label="Dismiss"
        title="Dismiss"
        className="ml-1 rounded p-0.5 hover:bg-accent hover:text-foreground"
        onClick={() => {
          saveDismissed();
          setDismissed(true);
        }}
      >
        <X className="size-3" aria-hidden />
      </button>
    </p>
  );
}
