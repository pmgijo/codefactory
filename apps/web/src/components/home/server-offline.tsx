import { Loader2, PlugZap } from "lucide-react";
import type { ReactNode } from "react";
import { platform } from "@/lib/platform";
import { cn } from "@/lib/utils";

/** Where this UI runs, for how to start the server: the desktop app, a checkout or an install. */
export type ServerRuntime = "desktop" | "checkout" | "installed";

export function currentRuntime(): ServerRuntime {
  if (platform.capabilities.restartsServer) return "desktop";
  return import.meta.env.DEV ? "checkout" : "installed";
}

const Code = ({ children }: { children: ReactNode }) => (
  <code className="rounded bg-muted px-1 py-px font-mono text-[0.92em] text-foreground">
    {children}
  </code>
);

/** How to get the server back, in this runtime's terms. */
export function StartServerHint({ runtime }: { runtime: ServerRuntime }) {
  if (runtime === "desktop")
    return (
      <>
        The app starts its server itself and offers <strong>Restart</strong> if it stops. If nothing
        comes up, quit CodeFactory and open it again.
      </>
    );
  if (runtime === "checkout")
    return (
      <>
        From your CodeFactory checkout, run <Code>pnpm dev</Code>. For an installed copy, run{" "}
        <Code>codefactory</Code> in a terminal.
      </>
    );
  return (
    <>
      Run <Code>codefactory</Code> in a terminal (or <Code>npx codefactory</Code>).{" "}
      <Code>codefactory doctor</Code> says what's wrong if it won't start.
    </>
  );
}

/**
 * Home while the UI can't reach the server (§13): what that means and how to start it, instead
 * of zeros and an empty project list. The page reconnects by itself.
 */
export function ServerOffline({
  compact = false,
  runtime = currentRuntime(),
}: {
  /** One short paragraph, for Chief's dock. */
  compact?: boolean;
  runtime?: ServerRuntime;
}) {
  if (compact)
    return (
      <div
        className="flex-1 space-y-2 p-4 text-xs text-muted-foreground"
        data-testid="chief-offline"
      >
        <p className="font-medium text-foreground">Can't reach the CodeFactory server</p>
        <p>Chief can't take messages until it's back. Home says how to start it.</p>
      </div>
    );
  return (
    <div
      role="status"
      className="rounded-xl border border-border bg-card px-5 py-5"
      data-testid="home-offline"
    >
      <div className="flex items-center gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-status-waiting/12 text-status-waiting">
          <PlugZap className="size-4" aria-hidden />
        </span>
        <h3 className="text-[15px] font-medium">Can't reach the CodeFactory server</h3>
      </div>
      <div className="mt-3 space-y-2 text-[13px] leading-relaxed text-muted-foreground">
        <p>
          Your projects, sessions and Chief live on the server, so Home can't show them right now.
          Agents in the middle of a turn keep running, and nothing is lost.
        </p>
        <p>
          <StartServerHint runtime={runtime} />
        </p>
        <p className="flex items-center gap-1.5 text-2xs">
          <Loader2 className="size-3 animate-spin" aria-hidden /> Trying again. This page updates by
          itself once the server answers.
        </p>
      </div>
    </div>
  );
}

/** The moment before saying the server can't be reached: a quiet line, never a warning. */
export function ServerConnecting({
  className,
  testId = "home-connecting",
}: {
  className?: string;
  testId?: string;
}) {
  return (
    <p
      className={cn("flex items-center gap-1.5 text-[13px] text-muted-foreground", className)}
      data-testid={testId}
    >
      <Loader2 className="size-3.5 animate-spin" aria-hidden /> Connecting…
    </p>
  );
}
