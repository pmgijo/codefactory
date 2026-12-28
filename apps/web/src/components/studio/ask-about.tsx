import type { StudioChange } from "@codefactory/contracts";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useStudioAction } from "@/lib/studio";

/**
 * Under a waiting change: ask what it means in your own words and read a plain answer. It decides
 * nothing; the exchange stays with the change.
 */
export function AskAbout({ projectId, change }: { projectId: string; change: StudioChange }) {
  const [question, setQuestion] = useState("");
  const ask = useStudioAction(projectId, (c, id, q: string) =>
    c.studio.askAboutChange(id, change.id, q),
  );
  const answering = change.asks.some((a) => a.status === "running");
  if (change.status !== "pending" && change.asks.length === 0) return null;
  return (
    <section className="space-y-2 border-t border-border pt-3" data-testid="studio-ask-about">
      {change.asks.map((a) => (
        <div key={a.id} className="space-y-0.5" aria-live="polite">
          <p className="font-medium">{a.question}</p>
          {a.status === "running" ? (
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <Loader2 className="size-3 animate-spin" /> Finding out…
            </p>
          ) : (
            <p className="leading-relaxed whitespace-pre-wrap text-muted-foreground">
              {a.answer ?? a.error}
            </p>
          )}
        </div>
      ))}
      {change.status === "pending" && (
        <form
          className="flex items-end gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const q = question.trim();
            if (q && !answering) ask.mutate(q, { onSuccess: () => setQuestion("") });
          }}
        >
          <Textarea
            rows={2}
            aria-label="Ask about this"
            placeholder={change.asks.length > 0 ? "Ask something else" : "Not clear? Ask about it"}
            value={question}
            maxLength={1_000}
            onChange={(e) => setQuestion(e.target.value)}
            className="max-h-48 min-h-14 text-xs"
            onKeyDown={(e) => {
              // Enter sends, Shift+Enter starts a new line; not while composing a character.
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }}
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={!question.trim() || answering || ask.isPending}
          >
            Ask
          </Button>
        </form>
      )}
    </section>
  );
}
