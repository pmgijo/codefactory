import type { StudioChange, StudioView } from "@codefactory/contracts";
import { Loader2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useStudioAction } from "@/lib/studio";
import { useAcceptedToast } from "./review-toast";

/**
 * Review's two answers besides accept and reject: edit what a change becomes and accept it as
 * edited, or ask for changes with a note, which sends that one change back to the panel. Also
 * what shows while the panel reworks it, and after.
 */

const EDITABLE = new Set<StudioChange["op"]>([
  "add-capability",
  "edit-capability",
  "add-epic",
  "add-story",
  "edit-story",
]);

/** The person can edit this change, or ask the panel to rework it. */
export const editable = (c: StudioChange) =>
  c.status === "pending" && EDITABLE.has(c.op) && c.rework?.status !== "running";

/** How much of a capability is built today, each with what it means. */
const STATES = [
  { value: "built", label: "Built: works end to end" },
  { value: "partial", label: "Partly built: some of it exists, with a gap" },
  { value: "missing", label: "Not started: nothing of it exists yet" },
] as const;

type State = (typeof STATES)[number]["value"];

interface Draft {
  title: string;
  summary: string;
  state: State;
  gap: string;
  criteria: string;
  /** The fields this change is about; the form shows only these. */
  show: { title: boolean; state: boolean; summary: boolean; gap: boolean; criteria: boolean };
}

function draftOf(view: StudioView, c: StudioChange): Draft {
  const cap = view.doc.domains.flatMap((d) => d.capabilities).find((x) => x.id === c.capabilityId);
  const hide = { title: false, state: false, summary: false, gap: false, criteria: false };
  const none = { title: "", summary: "", state: "missing" as State, gap: "", criteria: "" };
  switch (c.op) {
    case "add-capability":
      return {
        ...none,
        title: c.capability?.name ?? "",
        summary: c.capability?.summary ?? "",
        state: c.capability?.state ?? "missing",
        gap: c.capability?.gap?.line ?? "",
        show: { ...hide, title: true, state: true, summary: true, gap: true },
      };
    case "edit-capability": {
      const f = c.fields ?? {};
      return {
        ...none,
        title: cap?.name ?? c.title,
        summary: f.summary ?? cap?.summary ?? "",
        state: f.state ?? cap?.state ?? "missing",
        gap: (f.gap === undefined ? cap?.gap?.line : f.gap?.line) ?? "",
        show: {
          ...hide,
          state: "state" in f,
          summary: "summary" in f,
          gap: "gap" in f || (f.state !== undefined && f.state !== "built"),
        },
      };
    }
    case "add-epic":
      return {
        ...none,
        title: c.epic?.title ?? "",
        summary: c.epic?.summary ?? "",
        show: { ...hide, title: true, summary: true },
      };
    default:
      return {
        ...none,
        title: c.story?.title ?? "",
        summary: c.story?.summary ?? "",
        criteria: (c.story?.acceptanceCriteria ?? []).join("\n"),
        show: { ...hide, title: true, summary: true, criteria: true },
      };
  }
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <span className="text-2xs text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

export function EditForm({
  projectId,
  view,
  change,
  onDone,
}: {
  projectId: string;
  view: StudioView;
  change: StudioChange;
  onDone: () => void;
}) {
  const start = draftOf(view, change);
  const accepted = useAcceptedToast(projectId);
  const show = start.show;
  const [title, setTitle] = useState(start.title);
  const [summary, setSummary] = useState(start.summary);
  const [state, setState] = useState<State>(start.state);
  const [gap, setGap] = useState(start.gap);
  const [criteria, setCriteria] = useState(start.criteria);
  const save = useStudioAction(projectId, (c, id, accept: boolean) =>
    c.studio.editChange(id, change.id, {
      title: title.trim() || start.title || change.title,
      summary: show.summary ? summary.trim() : "",
      state: show.state ? state : null,
      gap: show.gap ? (state === "built" ? "" : gap.trim()) : null,
      acceptanceCriteria: show.criteria
        ? criteria
            .split("\n")
            .map((l) => l.replace(/^[-*]\s*/, "").trim())
            .filter(Boolean)
        : [],
      accept,
    }),
  );
  return (
    <form
      className="space-y-3"
      data-testid="studio-change-edit"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(true, {
          onSuccess: (v) => {
            const now = v.doc.changes.find((x) => x.id === change.id);
            if (now) accepted([now]);
            onDone();
          },
        });
      }}
    >
      <p className="text-2xs text-muted-foreground">
        Change what it becomes. The panel's version is kept under How this was decided.
      </p>
      {show.title && (
        <Field label="Title">
          <Input
            aria-label="Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="h-7 text-xs"
          />
        </Field>
      )}
      {show.state && (
        <Field label="How much is built today">
          <select
            aria-label="How much is built today"
            value={state}
            onChange={(e) => setState(e.target.value as State)}
            className="h-7 w-full rounded-md border border-input bg-background px-1.5 text-xs"
          >
            {STATES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </Field>
      )}
      {show.gap && state !== "built" && (
        <Field label="What's missing">
          <Textarea
            aria-label="What's missing"
            value={gap}
            onChange={(e) => setGap(e.target.value)}
            rows={3}
            className="text-xs"
          />
        </Field>
      )}
      {show.summary && (
        <Field label="Description">
          <Textarea
            aria-label="Description"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            rows={4}
            className="text-xs"
          />
        </Field>
      )}
      {show.criteria && (
        <Field label="Acceptance criteria, one per line">
          <Textarea
            aria-label="Acceptance criteria"
            value={criteria}
            onChange={(e) => setCriteria(e.target.value)}
            rows={Math.max(3, criteria.split("\n").length + 1)}
            className="text-xs"
          />
        </Field>
      )}
      <div className="flex flex-wrap gap-1.5">
        <Button type="submit" size="sm" variant="secondary" disabled={save.isPending}>
          Accept as edited
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={save.isPending}
          onClick={() => save.mutate(false, { onSuccess: onDone })}
        >
          Save, decide later
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function AskForm({
  projectId,
  change,
  onDone,
}: {
  projectId: string;
  change: StudioChange;
  onDone: () => void;
}) {
  const [note, setNote] = useState("");
  const ask = useStudioAction(projectId, (c, id, n: string) =>
    c.studio.reworkChange(id, change.id, n),
  );
  return (
    <form
      className="space-y-2"
      data-testid="studio-change-ask"
      onSubmit={(e) => {
        e.preventDefault();
        if (note.trim()) ask.mutate(note.trim(), { onSuccess: onDone });
      }}
    >
      <p className="text-2xs text-muted-foreground">
        Say what to change. The panel reworks just this one and brings it back here for you.
      </p>
      <Textarea
        autoFocus
        aria-label="What to change"
        placeholder="For example: keep it to one release, and drop the export part"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={3}
        className="text-xs"
      />
      <div className="flex gap-1.5">
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          disabled={!note.trim() || ask.isPending}
        >
          Send to the panel
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Where the person's note stands: being reworked, reworked, or failed. */
export function ReworkNote({ projectId, change }: { projectId: string; change: StudioChange }) {
  const cancel = useStudioAction(projectId, (c, id, _: null) =>
    c.studio.cancelRework(id, change.id),
  );
  const r = change.rework;
  if (!r && !change.edited) return null;
  return (
    <div className="space-y-1 text-xs">
      {r?.status === "running" && (
        <p className="flex items-center gap-2">
          <Loader2 className="size-3.5 shrink-0 animate-spin text-status-running" />
          <span className="min-w-0 flex-1">The panel is reworking this from your note.</span>
          <Button
            size="xs"
            variant="ghost"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate(null)}
          >
            Cancel
          </Button>
        </p>
      )}
      {r?.status === "done" && <p className="font-medium">Reworked from your note</p>}
      {r?.status === "failed" && (
        <p className="text-status-failed">The rework didn't finish: {r.error ?? "unknown error"}</p>
      )}
      {r && <p className="text-muted-foreground">Your note: “{r.note}”</p>}
      {change.edited && !r && <p className="text-muted-foreground">Edited by you</p>}
    </div>
  );
}
