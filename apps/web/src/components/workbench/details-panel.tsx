import type { ForkOrigin, Session, SessionChecks } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { Brain } from "lucide-react";
import type { ReactNode } from "react";
import { ProviderMark } from "@/components/common/bits";
import { AutonomyBadge } from "@/components/thread/autonomy";
import { Switch } from "@/components/ui/switch";
import { forkOriginLabel, forkOriginText } from "@/lib/fork-origin";
import { ago, duration, statusLabel } from "@/lib/format";
import { useSession } from "@/lib/queries";
import { useLayoutStore } from "@/stores/layout";
import { useVoiceStore } from "@/stores/voice";
import { ContextWindow } from "./context-window";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_1fr] items-baseline gap-3 py-1.5 text-[13px]">
      <span className="text-2xs text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

const startedByLabel = {
  user: "You",
  orchestrator: "Chief",
  pm: "Assistant",
  automation: "Automation",
};

/**
 * The session's project checks, frozen when it was created (§9 Project checks): exactly what
 * CodeFactory runs for it, whatever its agent writes in `.codefactory/project.json` since.
 */
function ChecksRow({ checks }: { checks: SessionChecks }) {
  return (
    <Row label="Checks">
      <ul className="space-y-0.5" data-testid="session-checks">
        {checks.commands.map((c, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the frozen list never changes
          <li key={i} className="flex items-baseline gap-1.5">
            <code className="min-w-0 truncate font-mono text-[12px]" title={c.command}>
              {c.command}
            </code>
            {c.timeoutSec !== undefined && (
              <span className="shrink-0 text-2xs text-muted-foreground">
                · {duration(c.timeoutSec * 1000)} limit
              </span>
            )}
          </li>
        ))}
      </ul>
      <span className="block text-2xs text-muted-foreground">
        {checks.untilPass
          ? `Keeps going until they pass, up to ${checks.maxRounds} ${checks.maxRounds === 1 ? "round" : "rounds"}`
          : "Keep going until checks pass is off"}
        {" · fixed when the session started"}
      </span>
    </Row>
  );
}

/**
 * The session a fork, a handoff or a review came from, the checkpoint its worktree started at
 * and, for a fork from a turn ("Fork from here"), where its conversation ends (§9).
 */
function ForkedFromRow({ origin }: { origin: ForkOrigin }) {
  const source = useSession(origin.sessionId);
  const text = forkOriginText(origin);
  return (
    <Row label={forkOriginLabel(origin).from}>
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId: origin.sessionId }}
        className="underline-offset-2 hover:underline"
      >
        {source ? (source.title ?? source.purpose) : origin.sessionId}
      </Link>
      <span className="block text-2xs text-muted-foreground">{text.code}</span>
      {text.conversation && (
        <span className="block text-2xs text-muted-foreground">{text.conversation}</span>
      )}
    </Row>
  );
}

/** Session metadata, usage and what's loaded into its context (§8.4, §12.4). */
export function DetailsPanel({ session }: { session: Session }) {
  const muted = useVoiceStore((s) => Boolean(s.muted[session.id]));
  const setMuted = useVoiceStore((s) => s.setMuted);
  const openTab = useLayoutStore((s) => s.openRightTab);

  return (
    <div className="h-full space-y-5 overflow-y-auto p-4 scroll-thin">
      <section className="divide-y divide-border/60">
        <Row label="Status">
          {statusLabel[session.status]}
          {session.progress && (
            <span className="block text-2xs text-muted-foreground">{session.progress.text}</span>
          )}
        </Row>
        <Row label="Purpose">{session.purpose}</Row>
        <Row label="Work key">
          <code className="font-mono text-[12px]">{session.workKey}</code>
        </Row>
        <Row label="Started by">
          {startedByLabel[session.startedBy.kind]} · {ago(session.createdAt)}
        </Row>
        {session.forkedFrom && <ForkedFromRow origin={session.forkedFrom} />}
        <Row label="Provider">
          <span className="inline-flex items-center gap-1.5">
            <ProviderMark provider={session.provider} /> {session.provider} ·{" "}
            {session.model ?? "default"}
            {session.effort ? ` · ${session.effort}` : ""}
          </span>
        </Row>
        <Row label="Autonomy">
          <AutonomyBadge level={session.autonomy} />
        </Row>
        {session.checks && session.checks.commands.length > 0 && (
          <ChecksRow checks={session.checks} />
        )}
        {session.branch && (
          <Row label="Branch">
            <code className="font-mono text-[12px]">{session.branch}</code>{" "}
            <span className="text-2xs text-muted-foreground">from {session.baseBranch}</span>
          </Row>
        )}
        {session.worktreePath ? (
          <Row label="Worktree">
            <code className="font-mono text-[11.5px] text-muted-foreground">
              {session.worktreePath}
            </code>
          </Row>
        ) : (
          // Runs in place: in the project folder, or the folder it was started in.
          <Row label="Folder">
            <code className="font-mono text-[11.5px] text-muted-foreground">{session.cwd}</code>
          </Row>
        )}
        {session.scope.paths && (
          <Row label="Scope">
            <code className="font-mono text-[12px]">{session.scope.paths.join(", ")}</code>
          </Row>
        )}
      </section>

      <ContextWindow session={session} />
      <p className="text-3xs text-muted-foreground">
        The documents and files this session works from are on the{" "}
        <button
          type="button"
          className="underline underline-offset-2 hover:text-foreground"
          onClick={() => openTab("context")}
        >
          Context tab
        </button>
        .
      </p>
      <div className="flex items-center justify-between gap-3 text-[13px]">
        <span>
          Read this session aloud
          <span className="block text-2xs text-muted-foreground">
            When read-aloud is on in Settings › Voice
          </span>
        </span>
        <Switch
          checked={!muted}
          onCheckedChange={(on) => setMuted(session.id, !on)}
          aria-label="Read this session aloud"
        />
      </div>
      <p className="flex items-center gap-1.5 text-3xs text-muted-foreground/70">
        <Brain className="size-3" /> Session {session.id} · resumable
        {session.resumeToken ? "" : " after first turn"}
      </p>
    </div>
  );
}
