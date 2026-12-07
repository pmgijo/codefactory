import type { BriefView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { MessageSquareText, Send } from "lucide-react";
import { useState } from "react";
import { SectionLabel } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useClient } from "@/lib/api";
import { useBriefChange } from "@/lib/requirements";

const PROMPTS = [
  "What did we not talk about that this needs?",
  "Which requirements are riskiest to build in this codebase?",
  "What could we leave out of the first release?",
  "Challenge the must-haves: which could wait?",
];

/**
 * Talk the brief through with its analyst: questions, what-ifs and challenges. It answers in its
 * own session (opened from here); it changes the draft only when asked to.
 */
export function BrainstormPanel({ projectId, view }: { projectId: string; view: BriefView }) {
  const client = useClient();
  const b = view.brief;
  const [text, setText] = useState("");
  const send = useBriefChange(
    projectId,
    b.id,
    (message: string) => client.requirements.message(projectId, b.id, message),
    { success: "Sent to the analyst" },
  );
  const submit = (message: string) => {
    if (!message.trim()) return;
    send.mutate(message.trim(), { onSuccess: () => setText("") });
  };
  return (
    <aside className="min-h-0 space-y-3 overflow-y-auto p-4" aria-label="Brainstorm">
      <SectionLabel className="flex items-center gap-1.5">
        <MessageSquareText className="size-3.5" /> Brainstorm
      </SectionLabel>
      {!view.analyst ? (
        <p className="text-2xs text-muted-foreground">
          Once the analyst has drafted, ask it anything about the brief: gaps, risks, what-ifs, or
          to change the draft.
        </p>
      ) : (
        <>
          <p className="text-2xs text-muted-foreground">
            The analyst knows the sources, the code and the draft. It answers in{" "}
            <Link
              to="/sessions/$sessionId"
              params={{ sessionId: view.analyst.sessionId }}
              className="text-primary hover:underline"
            >
              its conversation
            </Link>
            , and changes the draft only when you ask it to.
          </p>
          <div className="flex flex-wrap gap-1">
            {PROMPTS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setText(p)}
                className="rounded-full border border-border px-2 py-0.5 text-left text-3xs text-muted-foreground hover:border-input hover:text-foreground"
              >
                {p}
              </button>
            ))}
          </div>
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              submit(text);
            }}
          >
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Ask the analyst"
              className="h-28 text-[13px]"
              aria-label="Message to the analyst"
            />
            <Button
              type="submit"
              size="sm"
              className="w-full"
              disabled={!text.trim() || send.isPending}
            >
              <Send /> Send
            </Button>
          </form>
          {view.working && (
            <p className="text-2xs text-status-running">
              The analyst is working; your message waits its turn.
            </p>
          )}
        </>
      )}
    </aside>
  );
}
