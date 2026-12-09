import type {
  BriefOpenQuestion,
  BriefView,
  UpdateRequirementRequest,
} from "@codefactory/contracts";
import {
  ArrowRight,
  CheckCheck,
  ChevronRight,
  FileCheck2,
  HelpCircle,
  Scale,
  Sparkles,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { EmptyState, SectionLabel } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useClient } from "@/lib/api";
import { ticketsLabel, useBriefChange } from "@/lib/requirements";
import { cn } from "@/lib/utils";
import { Citations, Pill, RequirementCard } from "./requirement-card";

function Section({
  title,
  children,
  count,
}: {
  title: string;
  children: ReactNode;
  count?: number;
}) {
  return (
    <section className="space-y-2">
      <SectionLabel className="flex items-center gap-1.5">
        {title}
        {count !== undefined && <span className="tabular-nums">({count})</span>}
      </SectionLabel>
      {children}
    </section>
  );
}

function DetailsSection({
  title,
  count,
  children,
  initiallyOpen = false,
}: {
  title: string;
  count?: number;
  children: ReactNode;
  initiallyOpen?: boolean;
}) {
  return (
    <details open={initiallyOpen} className="group rounded-lg border border-border bg-card">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-[13px] font-medium [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 shrink-0 text-muted-foreground group-open:rotate-90" />
        {title}
        {count !== undefined && <span className="text-muted-foreground">({count})</span>}
      </summary>
      <div className="space-y-2 border-t border-border px-4 py-3">{children}</div>
    </details>
  );
}

function QuestionRow({
  q,
  onAnswer,
  blocking,
}: {
  q: BriefOpenQuestion;
  onAnswer: (answer: string | null) => void;
  blocking: boolean;
}) {
  const [draft, setDraft] = useState(q.answer ?? "");
  return (
    <li
      className={cn(
        "rounded-lg border border-border bg-card p-3",
        blocking && "border-destructive/40",
      )}
      id={q.id}
    >
      <div className="flex items-start gap-2">
        <HelpCircle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-[13px]">
            <span className="mr-1 font-mono text-2xs text-muted-foreground">{q.id}</span>
            {q.text}
          </p>
          <p className="text-3xs text-muted-foreground">
            {q.owner && `Ask: ${q.owner}. `}
            {q.why}
            {q.requirementIds.length > 0 && ` Affects ${q.requirementIds.join(", ")}.`}
          </p>
          <div className="flex items-start gap-2 pt-1">
            <Textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="The answer, and who gave it"
              className="h-14 min-h-0 text-[13px]"
              aria-label={`Answer to ${q.id}`}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={draft.trim() === (q.answer ?? "")}
              onClick={() => onAnswer(draft.trim() || null)}
            >
              {q.answer ? "Update" : "Answer"}
            </Button>
          </div>
        </div>
      </div>
    </li>
  );
}

/** The draft under review: decide on each requirement, answer questions, then approve. */
export function DraftView({
  projectId,
  view,
  onNext,
}: {
  projectId: string;
  view: BriefView;
  /** After approval: on to the brief's tickets (proposing them first when there are none). */
  onNext: () => void;
}) {
  const client = useClient();
  const b = view.brief;
  const update = useBriefChange(
    projectId,
    b.id,
    ({ id, change }: { id: string; change: UpdateRequirementRequest }) =>
      client.requirements.updateRequirement(projectId, b.id, id, change),
  );
  const answer = useBriefChange(
    projectId,
    b.id,
    ({ id, text }: { id: string; text: string | null }) =>
      client.requirements.answer(projectId, b.id, id, text),
  );
  const acceptAll = useBriefChange(projectId, b.id, () =>
    client.requirements.acceptAll(projectId, b.id),
  );
  const approve = useBriefChange(
    projectId,
    b.id,
    () => client.requirements.approve(projectId, b.id),
    {
      success: "Approved and written to the project",
    },
  );
  const draft = b.draft;
  if (!draft) {
    return (
      <EmptyState
        icon={<Sparkles />}
        title={view.working ? "The analyst is reading" : "No draft yet"}
      >
        {view.working
          ? "It reads every source and the project's code and context, then submits a draft here."
          : "Add sources, then choose Draft requirements. The analyst reads them with this project's code and drafts testable requirements with their sources."}
      </EmptyState>
    );
  }
  const findingsFor = (id: string) => view.findings.filter((f) => f.target === id);
  const blocking = view.findings.filter((f) => f.severity === "block");
  const proposed = draft.requirements.filter((r) => r.status === "proposed").length;
  const functional = draft.requirements.filter((r) => r.kind === "functional");
  const quality = draft.requirements.filter((r) => r.kind === "non_functional");
  const card = (r: (typeof draft.requirements)[number]) => (
    <RequirementCard
      key={r.id}
      req={r}
      sources={b.sources}
      findings={findingsFor(r.id)}
      onChange={(change) => update.mutate({ id: r.id, change })}
    />
  );

  return (
    <div className="space-y-6" data-testid="draft-view">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 p-3">
        <div className="min-w-0 flex-1 text-[13px]">
          <span className="font-medium">Round {draft.round}</span>
          <span className="text-muted-foreground">
            {" "}
            · {proposed} to decide · {draft.questions.filter((q) => !q.answer).length} open
            questions
            {blocking.length > 0 && (
              <span className="text-destructive"> · {blocking.length} blocking approval</span>
            )}
          </span>
          {b.approval && (
            <p className="text-2xs text-status-done">
              Approved and written to <code>{b.approval.path}</code>. Commit it with your other
              changes.
            </p>
          )}
        </div>
        {proposed > 0 && (
          <Button size="sm" variant="ghost" onClick={() => acceptAll.mutate(undefined)}>
            <CheckCheck /> Accept the rest
          </Button>
        )}
        <Button
          size="sm"
          variant={b.approval ? "outline" : "default"}
          disabled={blocking.length > 0 || approve.isPending || view.working}
          title={blocking.map((f) => `${f.target}: ${f.message}`).join("\n") || undefined}
          onClick={() => approve.mutate(undefined)}
        >
          <FileCheck2 /> {b.approval ? "Approve again" : "Approve"}
        </Button>
        {b.approval && (
          <Button size="sm" onClick={onNext} disabled={view.working && !b.workItems.length}>
            {b.workItems.length ? `Go to ${ticketsLabel(view)}` : `Propose ${ticketsLabel(view)}`}
            <ArrowRight />
          </Button>
        )}
      </div>

      <Section title="Overview">
        <p className="text-[13px] leading-relaxed">{draft.summary}</p>
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          <span className="font-medium text-foreground">Problem: </span>
          {draft.problem}
        </p>
      </Section>

      <div className="space-y-4">
        <div>
          <h3 className="text-sm font-semibold">Requirements to review</h3>
          <p className="mt-1 text-2xs text-muted-foreground">
            Review each requirement and choose whether to accept it, reject it or leave it out of
            scope.
          </p>
        </div>
        <Section title="Functional requirements" count={functional.length}>
          <div className="space-y-2">{functional.map(card)}</div>
        </Section>
        {quality.length > 0 && (
          <Section title="Quality requirements" count={quality.length}>
            <div className="space-y-2">{quality.map(card)}</div>
          </Section>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Questions and supporting details</h3>
        {draft.questions.length > 0 && (
          <DetailsSection
            title="Questions"
            count={draft.questions.length}
            initiallyOpen={draft.questions.some((q) =>
              findingsFor(q.id).some((f) => f.severity === "block"),
            )}
          >
            <p className="text-2xs text-muted-foreground">
              {draft.questions.filter((q) => !q.answer).length} unanswered
            </p>
            <ul className="space-y-2">
              {draft.questions.map((q) => (
                <QuestionRow
                  key={`${q.id}-${q.answeredAt ?? ""}`}
                  q={q}
                  blocking={findingsFor(q.id).some((f) => f.severity === "block")}
                  onAnswer={(text) => answer.mutate({ id: q.id, text })}
                />
              ))}
            </ul>
          </DetailsSection>
        )}
        {draft.conflicts.length > 0 && (
          <DetailsSection title="Sources disagree" count={draft.conflicts.length}>
            {draft.conflicts.map((c) => (
              <div
                key={c.id}
                id={c.id}
                className="rounded-lg border border-status-waiting/40 bg-status-waiting/5 p-3"
              >
                <p className="flex items-center gap-1.5 text-[13px] font-medium">
                  <Scale className="size-3.5" /> {c.topic}
                </p>
                <ul className="mt-1.5 space-y-1.5">
                  {c.positions.map((p) => (
                    <li key={p.text} className="text-[13px]">
                      {p.text}
                      <Citations sources={p.sources} all={b.sources} />
                    </li>
                  ))}
                </ul>
                {c.suggestion && (
                  <p className="mt-1.5 text-2xs text-muted-foreground">
                    Suggestion: {c.suggestion}
                  </p>
                )}
              </div>
            ))}
          </DetailsSection>
        )}

        {draft.goals.length > 0 && (
          <DetailsSection title="Goals" count={draft.goals.length}>
            <ul className="space-y-1 text-[13px]">
              {draft.goals.map((g) => (
                <li key={g.id}>
                  <span className="mr-1 font-mono text-2xs text-muted-foreground">{g.id}</span>
                  {g.text}
                  {g.measure ? (
                    <span className="text-muted-foreground"> · measure: {g.measure}</span>
                  ) : (
                    <span className="text-status-waiting"> · no measure yet</span>
                  )}
                </li>
              ))}
            </ul>
          </DetailsSection>
        )}

        {draft.scenarios.length > 0 && (
          <DetailsSection title="Scenarios" count={draft.scenarios.length}>
            {draft.scenarios.map((s) => (
              <div key={s.id} className="text-[13px]">
                <p className="font-medium">
                  <span className="mr-1 font-mono text-2xs text-muted-foreground">{s.id}</span>
                  {s.title} <span className="font-normal text-muted-foreground">({s.actor})</span>
                </p>
                <p className="whitespace-pre-line text-muted-foreground">{s.narrative}</p>
              </div>
            ))}
          </DetailsSection>
        )}

        {(draft.inScope.length > 0 || draft.outOfScope.length > 0) && (
          <DetailsSection title="Scope">
            <div className="grid gap-4 text-[13px] sm:grid-cols-2">
              <ul className="list-disc space-y-0.5 pl-4">
                {draft.inScope.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
              <ul className="space-y-0.5 text-muted-foreground">
                {draft.outOfScope.map((o) => (
                  <li key={o.text}>
                    Not: {o.text}
                    {o.reason && ` (${o.reason})`}
                  </li>
                ))}
              </ul>
            </div>
          </DetailsSection>
        )}

        {draft.notes.length > 0 && (
          <DetailsSection title="Decisions, assumptions and risks" count={draft.notes.length}>
            <ul className="space-y-1 text-[13px]">
              {draft.notes.map((n) => (
                <li key={`${n.kind}-${n.text}`} className="flex gap-2">
                  <Pill className="mt-0.5 bg-muted text-muted-foreground">{n.kind}</Pill>
                  <span>
                    {n.text}
                    {n.mitigation && (
                      <span className="text-muted-foreground"> Mitigation: {n.mitigation}</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </DetailsSection>
        )}

        {draft.stakeholders.length > 0 && (
          <DetailsSection title="Stakeholders" count={draft.stakeholders.length}>
            <ul className="space-y-0.5 text-[13px]">
              {draft.stakeholders.map((s) => (
                <li key={s.name}>
                  <span className="font-medium">{s.name}</span>
                  {s.role && `, ${s.role}`}
                  {s.interest && <span className="text-muted-foreground">: {s.interest}</span>}
                </li>
              ))}
            </ul>
          </DetailsSection>
        )}

        {draft.codeFindings.length > 0 && (
          <DetailsSection title="In the code today" count={draft.codeFindings.length}>
            <ul className="space-y-1 text-[13px]">
              {draft.codeFindings.map((f) => (
                <li key={f.path}>
                  <code className="rounded bg-muted px-1 font-mono text-2xs">{f.path}</code>{" "}
                  {f.note}
                </li>
              ))}
            </ul>
          </DetailsSection>
        )}

        {draft.glossary.length > 0 && (
          <DetailsSection title="Glossary">
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
              {draft.glossary.map((g) => (
                <div key={g.term} className="contents">
                  <dt className="font-medium">{g.term}</dt>
                  <dd className="text-muted-foreground">{g.meaning}</dd>
                </div>
              ))}
            </dl>
          </DetailsSection>
        )}
      </div>
    </div>
  );
}
