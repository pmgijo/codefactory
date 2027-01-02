import type { Session, SessionSpec, SessionStatus } from "@codefactory/contracts";
import { useMutation } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  FileCheck2,
  Loader2,
  MessageSquareWarning,
  Pencil,
  Plus,
  X,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useClient } from "@/lib/api";
import { setSpecHidden, useSpecHidden } from "@/lib/spec-hidden";
import { cn } from "@/lib/utils";
import { Markdown } from "./markdown";

/**
 * Spec first (§16.4): the agent's spec and acceptance criteria above the composer, for the person
 * to read, edit and approve (or ask for changes) before the agent builds. Once approved it folds
 * to one line that opens to the spec the work is built and reviewed against. Above the composer
 * the approved line can be hidden (`spec-hidden.ts`); the session's menu shows it again, and a
 * revised spec shows by itself.
 */
export function SpecCard({
  session,
  fitted = false,
}: {
  session: Session;
  /**
   * Above the composer: the card keeps to part of the screen, its spec scrolling inside it, so its
   * Approve and Request changes always stay in view. A side panel has the room to show it whole.
   */
  fitted?: boolean;
}) {
  const spec = session.spec;
  const hidden = useSpecHidden(session);
  if (!spec) return null;
  if (fitted && hidden) return null;
  const pending = spec.state === "waiting" || spec.state === "changes_requested";
  // The work is over (merged, closed, finished or archived) before a spec was handed in: there is
  // nothing left to approve, so the card goes rather than wait forever.
  if (pending && workOver(session)) return null;
  return (
    <div
      className="mx-auto w-full max-w-[var(--chat-width,46rem)] px-3 pb-2 sm:px-6"
      data-testid="spec-card"
    >
      {spec.state === "proposed" ? (
        // A revised version starts afresh: the card never approves text from an earlier one.
        <ProposedSpec
          key={`${session.id}:${spec.version}`}
          sessionId={session.id}
          spec={spec}
          fitted={fitted}
        />
      ) : (
        <SpecStatus
          spec={spec}
          sessionId={session.id}
          writing={WRITING.has(session.status)}
          onHide={fitted ? () => setSpecHidden(session, true) : undefined}
        />
      )}
    </div>
  );
}

const BADGE = {
  waiting: { label: "Being written", className: "bg-muted text-muted-foreground" },
  proposed: {
    label: "Ready for your approval",
    className: "bg-status-waiting/15 text-status-waiting",
  },
  changes_requested: { label: "Changes requested", className: "bg-muted text-muted-foreground" },
  approved: { label: "Approved", className: "bg-status-done/15 text-status-done" },
} as const;

function Header({ spec, children }: { spec: SessionSpec; children?: React.ReactNode }) {
  const badge = BADGE[spec.state];
  return (
    <div className="flex items-center gap-2">
      <FileCheck2 className="size-4 shrink-0 text-primary" />
      <span className="text-[13px] font-semibold">Spec</span>
      <span className={cn("rounded-full px-2 py-0.5 text-3xs font-medium", badge.className)}>
        {badge.label}
      </span>
      {spec.version > 1 && <span className="text-3xs text-muted-foreground">v{spec.version}</span>}
      <span className="ml-auto flex items-center gap-1">{children}</span>
    </div>
  );
}

/** The spec as the agent wrote it, and the numbered criteria. */
function SpecBody({
  text,
  criteria,
  scroll = true,
}: {
  text: string;
  criteria: readonly string[];
  /** Scroll the text in a box of its own (off where the whole card already scrolls). */
  scroll?: boolean;
}) {
  return (
    <div className="space-y-3">
      <div
        className={cn(
          "chat-compact rounded-lg border border-border bg-background/60 px-3 py-2",
          scroll && "max-h-[40vh] overflow-y-auto scroll-thin",
        )}
      >
        <Markdown>{text}</Markdown>
      </div>
      <div>
        <p className="mb-1.5 text-2xs font-medium tracking-wide text-muted-foreground uppercase">
          Acceptance criteria · {criteria.length}
        </p>
        <ol className="space-y-1" data-testid="spec-criteria">
          {criteria.map((c, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a read-only list numbered by position
            <li key={i} className="flex items-start gap-2 text-[13px] leading-snug">
              <span className="mt-px flex size-4.5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-3xs font-semibold text-primary">
                {i + 1}
              </span>
              <span className="min-w-0 wrap-break-word">{c}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** Waiting, changes requested or approved: one line, the approved spec opening on demand. */
function SpecStatus({
  spec,
  sessionId,
  writing,
  onHide,
}: {
  spec: SessionSpec;
  sessionId: string;
  /** The agent is in a turn (or about to be), so a spec may still come. */
  writing: boolean;
  /** Hide the approved spec's line (above the composer only). */
  onHide?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const approved = spec.state === "approved";
  if (!approved && !writing) return <SpecNotHandedIn spec={spec} sessionId={sessionId} />;
  const line =
    spec.state === "waiting"
      ? "The agent is writing the spec and acceptance criteria. Nothing is built until you approve them."
      : spec.state === "changes_requested"
        ? "The agent is revising the spec with your changes."
        : spec.editedByUser
          ? "Approved with your edits: the agent builds to this, and the review checks every criterion."
          : "Approved: the agent builds to this, and the review checks every criterion.";
  return (
    <div className="space-y-2 rounded-xl border border-border bg-card px-3.5 py-2.5">
      <Header spec={spec}>
        {approved && (
          <Button variant="ghost" size="xs" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? "Hide" : "View"}
            <ChevronDown className={cn("transition-transform", open && "rotate-180")} />
          </Button>
        )}
        {approved && onHide && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Hide the spec"
            title="Hide the spec. The session's menu (…) shows it again."
            onClick={onHide}
          >
            <X />
          </Button>
        )}
      </Header>
      <p className="flex items-center gap-1.5 text-2xs text-muted-foreground">
        {spec.state === "waiting" && <Loader2 className="size-3 animate-spin" />}
        {line}
      </p>
      {spec.state === "changes_requested" && spec.feedback && (
        <p className="border-l-2 border-border pl-2 text-2xs whitespace-pre-wrap text-muted-foreground">
          {spec.feedback}
        </p>
      )}
      {approved && open && <SpecBody text={spec.text} criteria={spec.criteria} />}
    </div>
  );
}

/** Statuses in which the agent is working or about to: a spec may still be handed in. */
const WRITING: ReadonlySet<SessionStatus> = new Set(["created", "queued", "starting", "running"]);

/** The session's work ended: its pull request merged or closed, or the session done or archived. */
function workOver(session: Session): boolean {
  const pr = session.pr?.state;
  return (
    pr === "merged" ||
    pr === "closed" ||
    session.status === "completed" ||
    Boolean(session.archivedAt)
  );
}

const ASK_FOR_SPEC =
  "Hand in your spec and acceptance criteria with submit_spec before you change any code, then end your turn and wait for my approval.";

/**
 * The agent ended its turn without handing in the spec it owes (it may have asked something, or
 * skipped it): said as it is, with no spinner, and a way to ask for it.
 */
function SpecNotHandedIn({ spec, sessionId }: { spec: SessionSpec; sessionId: string }) {
  const client = useClient();
  const ask = useMutation({
    mutationFn: () => client.sendMessage(sessionId, { text: ASK_FOR_SPEC }, "queue"),
    onSuccess: () => toast.success("Asked the agent for its spec"),
    onError: (e) => toast.error("Couldn't send", { description: e.message }),
  });
  const revising = spec.state === "changes_requested";
  return (
    <div className="space-y-2 rounded-xl border border-border bg-card px-3.5 py-2.5">
      <div className="flex items-center gap-2">
        <FileCheck2 className="size-4 shrink-0 text-muted-foreground" />
        <span className="text-[13px] font-semibold">Spec</span>
        <span className="rounded-full bg-muted px-2 py-0.5 text-3xs font-medium text-muted-foreground">
          Not handed in
        </span>
        <Button
          variant="outline"
          size="xs"
          className="ml-auto"
          disabled={ask.isPending}
          onClick={() => ask.mutate()}
        >
          {ask.isPending && <Loader2 className="animate-spin" />}
          Ask for the spec
        </Button>
      </div>
      <p className="text-2xs text-muted-foreground">
        {revising
          ? "The agent stopped without handing in the revised spec. Nothing is built until you approve one."
          : "The agent stopped without handing in a spec. Nothing is built until you approve one."}
      </p>
    </div>
  );
}

/** The spec waiting for the person: read, edit, approve or ask for changes. */
function ProposedSpec({
  sessionId,
  spec,
  fitted,
}: {
  sessionId: string;
  spec: SessionSpec;
  fitted: boolean;
}) {
  const client = useClient();
  const [mode, setMode] = useState<"read" | "edit" | "changes">("read");
  const [text, setText] = useState(spec.text);
  const [criteria, setCriteria] = useState<string[]>([...spec.criteria]);
  const [feedback, setFeedback] = useState("");
  const kept = criteria.map((c) => c.trim()).filter(Boolean);
  const decide = useMutation({
    mutationFn: (approve: boolean) =>
      client.decideSpec(
        sessionId,
        approve
          ? { decision: "approve", version: spec.version, text: text.trim(), criteria: kept }
          : { decision: "request_changes", version: spec.version, feedback: feedback.trim() },
      ),
    onSuccess: (_r, approve) =>
      toast.success(
        approve ? "Spec approved: the agent builds to it" : "Changes sent to the agent",
      ),
    onError: (e) => toast.error("Couldn't send your decision", { description: e.message }),
  });
  const edited = text !== spec.text || kept.join("\n") !== spec.criteria.join("\n");
  const canApprove = text.trim().length > 0 && kept.length > 0 && !decide.isPending;

  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-status-waiting/40 bg-card px-4 py-3 shadow-sm ring-1 ring-status-waiting/10",
        // Above the composer the card keeps to part of the screen: the spec scrolls inside it and
        // the buttons below stay in view, however long the spec.
        fitted && "max-h-[55vh]",
      )}
    >
      <Header spec={spec}>
        {mode === "read" && (
          <Button variant="ghost" size="xs" onClick={() => setMode("edit")}>
            <Pencil /> Edit
          </Button>
        )}
      </Header>
      <p className="text-2xs text-muted-foreground">
        Read what the agent will build and how "done" will be checked. Edit anything, then approve:
        nothing is built before you do.
      </p>

      <div
        className={cn(
          "space-y-3",
          fitted && "-mx-1 min-h-0 flex-1 overflow-y-auto px-1 scroll-thin",
        )}
      >
        {mode === "edit" ? (
          <div className="space-y-3">
            <Textarea
              aria-label="Spec"
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="min-h-40 font-mono text-xs"
            />
            <div className="space-y-1.5">
              <p className="text-2xs font-medium tracking-wide text-muted-foreground uppercase">
                Acceptance criteria
              </p>
              {criteria.map((c, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows are edited in place by position
                <div key={i} className="flex items-center gap-2">
                  <span className="w-4 text-right text-3xs text-muted-foreground">{i + 1}</span>
                  <Input
                    aria-label={`Criterion ${i + 1}`}
                    value={c}
                    onChange={(e) =>
                      setCriteria((all) => all.map((x, j) => (j === i ? e.target.value : x)))
                    }
                    className="h-8 text-[13px]"
                  />
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Remove criterion ${i + 1}`}
                    onClick={() => setCriteria((all) => all.filter((_, j) => j !== i))}
                  >
                    <X />
                  </Button>
                </div>
              ))}
              <Button variant="ghost" size="xs" onClick={() => setCriteria((all) => [...all, ""])}>
                <Plus /> Add criterion
              </Button>
            </div>
            <div className="flex justify-end">
              <Button variant="outline" size="sm" onClick={() => setMode("read")}>
                Done editing
              </Button>
            </div>
          </div>
        ) : (
          <SpecBody text={text} criteria={kept} scroll={!fitted} />
        )}

        {mode === "changes" && (
          <Textarea
            aria-label="What to change"
            placeholder="What should the agent change in the spec?"
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            className="min-h-20 text-[13px]"
          />
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
        {edited && <span className="mr-auto text-3xs text-muted-foreground">Edited by you</span>}
        {mode === "changes" ? (
          <>
            <Button variant="ghost" size="sm" onClick={() => setMode("read")}>
              Cancel
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!feedback.trim() || decide.isPending}
              onClick={() => decide.mutate(false)}
            >
              <MessageSquareWarning /> Send changes
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" size="sm" onClick={() => setMode("changes")}>
              Request changes
            </Button>
            <Button size="sm" disabled={!canApprove} onClick={() => decide.mutate(true)}>
              {decide.isPending ? <Loader2 className="animate-spin" /> : <Check />}
              {edited ? "Approve with edits and build" : "Approve and build"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
