import type {
  BriefFinding,
  BriefRequirement,
  BriefSource,
  RequirementPriority,
  UpdateRequirementRequest,
} from "@codefactory/contracts";
import { AlertTriangle, Ban, Check, Code2, Pencil, Quote, Undo2, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const PRIORITY: Record<RequirementPriority, { label: string; className: string }> = {
  must: { label: "Must", className: "bg-destructive/10 text-destructive" },
  should: { label: "Should", className: "bg-status-waiting/12 text-status-waiting" },
  could: { label: "Could", className: "bg-status-running/10 text-status-running" },
  wont: { label: "Won't", className: "bg-muted text-muted-foreground" },
};

const STATUS: Record<BriefRequirement["status"], string> = {
  proposed: "",
  accepted: "border-status-done/40",
  out_of_scope: "opacity-60",
  rejected: "opacity-50",
};

export function Pill({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <span className={cn("rounded px-1.5 py-px text-3xs font-medium whitespace-nowrap", className)}>
      {children}
    </span>
  );
}

/** Citations: the source's own words, with where they were said. */
export function Citations({
  sources,
  all,
}: {
  sources: BriefRequirement["sources"];
  all: BriefSource[];
}) {
  if (sources.length === 0) return null;
  const title = (id: string) => all.find((s) => s.id === id)?.title ?? id;
  return (
    <ul className="space-y-0.5">
      {sources.map((c) => (
        <li
          key={`${c.sourceId}-${c.at ?? ""}-${c.quote}`}
          className="flex gap-1.5 text-3xs text-muted-foreground"
        >
          <Quote className="mt-px size-3 shrink-0" />
          <span>
            {c.quote && <span className="italic">“{c.quote}” · </span>}
            <span className="whitespace-nowrap">
              {title(c.sourceId)}
              {c.at && `, ${c.at}`}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function EditDialog({
  req,
  onClose,
  onSave,
}: {
  req: BriefRequirement;
  onClose: () => void;
  onSave: (change: UpdateRequirementRequest) => void;
}) {
  const [title, setTitle] = useState(req.title);
  const [statement, setStatement] = useState(req.statement);
  const [priority, setPriority] = useState(req.priority);
  const [acceptance, setAcceptance] = useState(req.acceptance.join("\n"));
  const [comment, setComment] = useState(req.comment);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit {req.id}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-[13px]">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" />
          <Textarea
            value={statement}
            onChange={(e) => setStatement(e.target.value)}
            aria-label="Statement"
            className="h-24"
          />
          <label className="flex items-center gap-2">
            <span className="text-2xs text-muted-foreground">Priority</span>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as RequirementPriority)}
              className="h-7 rounded-md border border-input bg-transparent px-2 text-[13px]"
            >
              {(Object.keys(PRIORITY) as RequirementPriority[]).map((p) => (
                <option key={p} value={p}>
                  {PRIORITY[p].label}
                </option>
              ))}
            </select>
          </label>
          <div className="block space-y-1">
            <span className="text-2xs text-muted-foreground">
              Acceptance criteria, one per line (Given … when … then …)
            </span>
            <Textarea
              value={acceptance}
              onChange={(e) => setAcceptance(e.target.value)}
              aria-label="Acceptance criteria"
              className="h-32"
            />
          </div>
          <div className="block space-y-1">
            <span className="text-2xs text-muted-foreground">
              Note for the analyst and the team (optional)
            </span>
            <Textarea
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              aria-label="Note"
              className="h-16"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!title.trim() || !statement.trim()}
            onClick={() => {
              onSave({
                title: title.trim(),
                statement: statement.trim(),
                priority,
                acceptance: acceptance
                  .split("\n")
                  .map((a) => a.trim())
                  .filter(Boolean),
                comment,
              });
              onClose();
            }}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** One requirement with the person's decision buttons, its findings and its citations. */
export function RequirementCard({
  req,
  sources,
  findings,
  onChange,
}: {
  req: BriefRequirement;
  sources: BriefSource[];
  findings: BriefFinding[];
  onChange: (change: UpdateRequirementRequest) => void;
}) {
  const [editing, setEditing] = useState(false);
  const decided = req.status !== "proposed";
  return (
    <article
      id={req.id}
      className={cn("rounded-lg border border-border bg-card p-3.5", STATUS[req.status])}
      data-testid={`requirement-${req.id}`}
    >
      <header className="flex flex-wrap items-center gap-1.5">
        <span className="font-mono text-2xs text-muted-foreground">{req.id}</span>
        <h4 className="min-w-0 flex-1 text-[13px] font-medium">{req.title}</h4>
        <Pill className={PRIORITY[req.priority].className}>{PRIORITY[req.priority].label}</Pill>
        {req.kind === "non_functional" && (
          <Pill className="bg-muted text-muted-foreground">{req.category}</Pill>
        )}
        {req.basis === "inferred" && (
          <Pill className="bg-status-waiting/12 text-status-waiting">inferred</Pill>
        )}
        {req.fit !== "unknown" && <Pill className="bg-muted text-muted-foreground">{req.fit}</Pill>}
        {req.edited && <Pill className="bg-primary/10 text-primary">edited</Pill>}
      </header>
      <p className="mt-1.5 text-[13px] leading-relaxed">{req.statement}</p>
      {req.rationale && <p className="mt-1 text-2xs text-muted-foreground">Why: {req.rationale}</p>}
      {req.acceptance.length > 0 && (
        <div className="mt-2">
          <p className="text-2xs font-medium">Acceptance criteria</p>
          <ul className="mt-1 space-y-0.5 border-l-2 border-border pl-2.5">
            {req.acceptance.map((a) => (
              <li key={a} className="text-2xs text-foreground/85">
                {a}
              </li>
            ))}
          </ul>
        </div>
      )}
      {req.codeRefs.length > 0 && (
        <p className="mt-2 flex flex-wrap items-center gap-1 text-3xs text-muted-foreground">
          <Code2 className="size-3" />
          {req.codeRefs.map((c) => (
            <code key={c} className="rounded bg-muted px-1 font-mono">
              {c}
            </code>
          ))}
        </p>
      )}
      <div className="mt-2">
        <Citations sources={req.sources} all={sources} />
      </div>
      {findings.length > 0 && (
        <ul className="mt-2 space-y-0.5">
          {findings.map((f) => (
            <li
              key={f.message}
              className={cn(
                "flex items-center gap-1.5 text-2xs",
                f.severity === "block" ? "text-destructive" : "text-status-waiting",
              )}
            >
              <AlertTriangle className="size-3 shrink-0" />
              {f.message}
            </li>
          ))}
        </ul>
      )}
      {req.comment && (
        <p className="mt-2 rounded bg-muted px-2 py-1 text-2xs">Note: {req.comment}</p>
      )}
      <footer className="mt-2.5 flex flex-wrap items-center gap-1">
        {decided ? (
          <>
            <span
              className={cn(
                "text-2xs font-medium",
                req.status === "accepted" ? "text-status-done" : "text-muted-foreground",
              )}
            >
              {req.status === "accepted"
                ? "Accepted"
                : req.status === "out_of_scope"
                  ? "Out of scope"
                  : "Rejected"}
            </span>
            <Button size="xs" variant="ghost" onClick={() => onChange({ status: "proposed" })}>
              <Undo2 /> Undo
            </Button>
          </>
        ) : (
          <>
            <Button size="xs" variant="outline" onClick={() => onChange({ status: "accepted" })}>
              <Check /> Accept
            </Button>
            <Button size="xs" variant="ghost" onClick={() => onChange({ status: "out_of_scope" })}>
              <Ban /> Out of scope
            </Button>
            <Button size="xs" variant="ghost" onClick={() => onChange({ status: "rejected" })}>
              <X /> Reject
            </Button>
          </>
        )}
        <Button size="xs" variant="ghost" className="ml-auto" onClick={() => setEditing(true)}>
          <Pencil /> Edit
        </Button>
      </footer>
      {editing && <EditDialog req={req} onClose={() => setEditing(false)} onSave={onChange} />}
    </article>
  );
}
