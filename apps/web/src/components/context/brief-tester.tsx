import {
  CONTEXT_BRIEF_MAX_DOCS,
  CONTEXT_BRIEF_TOKENS,
  type WorkType,
} from "@codefactory/contracts";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Segmented } from "@/components/automations/form-bits";
import { SectionLabel } from "@/components/common/bits";
import { Textarea } from "@/components/ui/textarea";
import { useClient } from "@/lib/api";
import { useDebouncedValue } from "@/lib/search";

type TypeChoice = WorkType | "any";

/**
 * "Try a brief" (§12.7): paste an issue and see which documents its builder would get, with the
 * keywords that brought each one in and what the brief costs. Nothing is sent or counted.
 */
export function ContextBriefTester({
  projectId,
  onOpen,
}: {
  projectId: string;
  onOpen: (slug: string) => void;
}) {
  const client = useClient();
  const [text, setText] = useState("");
  const [type, setType] = useState<TypeChoice>("any");
  const settled = useDebouncedValue(text, 300);
  const { data } = useQuery({
    queryKey: ["context", "plan", projectId, settled, type],
    queryFn: () =>
      client.context.plan(projectId, { text: settled, workType: type === "any" ? null : type }),
    placeholderData: (previous) => previous,
  });
  const plan = data?.plan;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 p-6" data-testid="context-tester">
      <div>
        <h2 className="text-[15px] font-semibold tracking-tight">Try a brief</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Paste an issue or describe a task to see which documents its agent would get. A brief
          carries at most {CONTEXT_BRIEF_MAX_DOCS} summaries and about{" "}
          {CONTEXT_BRIEF_TOKENS.toLocaleString("en-US")} tokens, however large the library is;
          agents read the rest when they need it.
        </p>
      </div>
      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={5}
        placeholder="Add KYC checks to the onboarding flow…"
        aria-label="Work to try"
      />
      <Segmented<TypeChoice>
        label="Work type"
        value={type}
        onChange={setType}
        options={[
          { id: "any", label: "Any type" },
          { id: "bug", label: "Bug" },
          { id: "feature", label: "Feature" },
          { id: "docs", label: "Docs" },
        ]}
      />
      {plan && (
        <div className="space-y-4">
          <div>
            <SectionLabel className="mb-2 flex items-center">
              In the brief
              <span className="ml-auto tabular-nums">
                {plan.injected.length} · ~{plan.tokens} tokens
              </span>
            </SectionLabel>
            {plan.injected.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-2xs text-muted-foreground">
                No document matches or is close to this work. Documents sent in every brief would
                still be here.
              </p>
            ) : (
              <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
                {plan.injected.map((d) => (
                  <li key={d.slug} className="px-3 py-2" data-testid="context-plan-entry">
                    <button
                      type="button"
                      onClick={() => onOpen(d.slug)}
                      className="text-left text-[13px] font-medium hover:underline"
                    >
                      {d.title}
                    </button>
                    <p className="text-2xs text-muted-foreground">{d.summary}</p>
                    <p className="mt-0.5 text-3xs text-muted-foreground/90">
                      {d.reason === "always"
                        ? "Sent in every brief"
                        : d.reason === "similar"
                          ? `No keyword matched, but its text is close to this work${d.similarity !== undefined ? ` (similarity ${d.similarity.toFixed(2)})` : ""}`
                          : `Matched: ${d.matched.join(", ")}`}
                      {d.overdue && <span className="text-status-waiting"> · review overdue</span>}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {plan.listed.length > 0 && (
            <div>
              <SectionLabel className="mb-2">Named, read on demand</SectionLabel>
              <p className="text-2xs text-muted-foreground">
                {plan.listed.map((d) => d.title).join(" · ")}
              </p>
            </div>
          )}
          <p className="text-3xs text-muted-foreground">
            {plan.more} more {plan.more === 1 ? "document" : "documents"} in the library, found by
            agents with <code className="font-mono">list_context</code>.
          </p>
        </div>
      )}
    </div>
  );
}
