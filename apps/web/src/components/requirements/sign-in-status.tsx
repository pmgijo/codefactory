import { Link } from "@tanstack/react-router";
import { Loader2, LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useJiraSignIn, useJiraStatus } from "@/lib/jira";
import { useTeamsSignIn, useTeamsStatus } from "@/lib/teams";
import { cn } from "@/lib/utils";

/** A source read through a sign-in: Teams and SharePoint through Microsoft, Confluence through Atlassian. */
export type SignedSource = "teams" | "confluence" | "sharepoint";

export const isSignedSource = (key: string): key is SignedSource =>
  key === "teams" || key === "confluence" || key === "sharepoint";

type SignInState = "connected" | "signin" | "pending" | "setup";

/** Where a source's sign-in stands, from the same status Settings shows, and its Sign in. */
export function useSourceSignIn(kind: SignedSource) {
  const microsoft = kind !== "confluence";
  const teams = useTeamsStatus();
  const jira = useJiraStatus();
  const teamsSignIn = useTeamsSignIn().signIn;
  const jiraSignIn = useJiraSignIn().signIn;
  const status = microsoft ? teams.data : jira.data;
  const mutation = microsoft ? teamsSignIn : jiraSignIn;
  let state: SignInState = "signin";
  if (!status) state = "signin";
  else if (status.state === "unconfigured") state = "setup";
  else if (status.state === "pending") state = "pending";
  else if (status.state === "connected") {
    // The Teams web sign-in reads chats only; SharePoint needs the Microsoft app sign-in.
    const webOnly = kind === "sharepoint" && teams.data?.connection === "teams_web";
    state = webOnly ? "setup" : "connected";
  }
  return {
    state,
    error: status?.state === "error" ? status.error : null,
    loading: microsoft ? teams.isPending : jira.isPending,
    signIn: () => mutation.mutate(),
    signingIn: mutation.isPending,
  };
}

const TAG: Record<SignInState, string> = {
  connected: "Connected",
  signin: "Sign in",
  pending: "Signing in…",
  setup: "Set up",
};

/** A small tag beside a source kind: Connected, or what it needs first. */
export function SignInTag({ kind, className }: { kind: SignedSource; className?: string }) {
  const { state, loading } = useSourceSignIn(kind);
  if (loading) return null;
  return (
    <span
      data-testid={`sign-in-${kind}`}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 text-2xs leading-4",
        state === "connected"
          ? "border-status-done/40 text-status-done"
          : "border-border text-muted-foreground",
        className,
      )}
    >
      {state === "connected" && <span className="size-1.5 rounded-full bg-status-done" />}
      {TAG[state]}
    </span>
  );
}

/** In a source's form: nothing once signed in, else what to do, with a Sign in button. */
export function SignInLine({ kind }: { kind: SignedSource }) {
  const { state, error, loading, signIn, signingIn } = useSourceSignIn(kind);
  if (loading || state === "connected") return null;
  const name = kind === "confluence" ? "Atlassian" : "Microsoft";
  // Only the Microsoft sign-in needs setting up first (Settings › Microsoft Teams).
  if (state === "setup") {
    return (
      <p className="text-2xs text-muted-foreground">
        Set the Microsoft sign-in up first in{" "}
        <Link
          to="/settings/$section"
          params={{ section: "teams" }}
          className="text-primary hover:underline"
        >
          Settings
        </Link>
        .
      </p>
    );
  }
  return (
    <div className="flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5">
      <p className="flex-1 text-2xs text-muted-foreground">
        {error ?? `Not signed in to ${name} yet.`}
      </p>
      <Button size="sm" variant="outline" disabled={signingIn} onClick={signIn}>
        {state === "pending" || signingIn ? <Loader2 className="animate-spin" /> : <LogIn />}
        {state === "pending" ? "Open again" : "Sign in"}
      </Button>
    </div>
  );
}
