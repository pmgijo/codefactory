import type { ContextPlanEntry } from "@codefactory/contracts";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Plus, X } from "lucide-react";
import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useClient } from "@/lib/api";
import { contextKeys, useContextLibrary } from "@/lib/context";
import { addDocument, removeDocument, restoreDocument } from "@/lib/context-choice";
import { useDebouncedValue } from "@/lib/search";
import { cn } from "@/lib/utils";
import { getDraft, newSessionDraftKey, useComposerStore } from "@/stores/composer";
import { getNewSessionDraft, useNewSessionStore } from "@/stores/new-session";

const how = (d: ContextPlanEntry) =>
  d.reason === "always"
    ? "always"
    : d.reason === "added"
      ? "added"
      : d.reason === "similar"
        ? "similar text"
        : `matches ${d.matched.join(", ")}`;

/** Adding a document the message doesn't mention: the library's documents, less those in it. */
function AddDocument({ projectId, taken }: { projectId: string; taken: Set<string> }) {
  const [open, setOpen] = useState(false);
  const library = useContextLibrary(projectId).data;
  const { setContext } = useNewSessionStore.getState();
  const choice = useNewSessionStore((s) => getNewSessionDraft(s, projectId).context);
  const options = (library?.docs ?? []).filter((d) => !taken.has(d.slug) && d.summary !== "");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-6 items-center gap-1 rounded-full border border-dashed border-border px-2 text-2xs text-muted-foreground hover:border-primary/40 hover:text-foreground"
        >
          <Plus className="size-3" /> Add
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-72 w-72 overflow-y-auto p-1 scroll-thin">
        {options.length === 0 ? (
          <p className="px-2 py-2 text-2xs text-muted-foreground">
            Every document is in it already.
          </p>
        ) : (
          options.map((d) => (
            <button
              key={d.slug}
              type="button"
              onClick={() => {
                setContext(projectId, addDocument(choice, d.slug));
                setOpen(false);
              }}
              className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-accent"
            >
              <span className="block truncate text-[13px] font-medium">{d.meta.title}</span>
              <span className="block truncate font-mono text-3xs text-muted-foreground">
                {d.slug}
              </span>
            </button>
          ))
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * Under the New session composer (§12.7): the project documents this first message will carry,
 * as you type, each with why it matched and a way to take it out, and a way to add another. The
 * same plan the server will send, with your changes. Hidden while the project has no library.
 */
export function ContextStrip({ projectId }: { projectId: string }) {
  const client = useClient();
  const text = useComposerStore((s) => getDraft(s, newSessionDraftKey(projectId)).text);
  const choice = useNewSessionStore((s) => getNewSessionDraft(s, projectId).context);
  const { setContext } = useNewSessionStore.getState();
  const settled = useDebouncedValue(text, 300);
  const library = useContextLibrary(projectId).data;
  const plan = useQuery({
    queryKey: [...contextKeys.all, "plan", projectId, "new-session", settled, choice ?? null],
    queryFn: () =>
      client.context.plan(projectId, {
        text: settled,
        // The same defaults the server fills in: nothing left out and nothing added.
        choice: { exclude: choice?.exclude ?? [], include: choice?.include ?? [] },
      }),
    enabled: (library?.docs.length ?? 0) > 0,
    placeholderData: (previous) => previous,
  });
  const injected = plan.data?.plan.injected ?? [];
  const excluded = (library?.docs ?? []).filter((d) => choice?.exclude?.includes(d.slug));
  if (!library || library.docs.length === 0) return null;
  return (
    <div
      className="mx-auto flex w-full max-w-[var(--chat-width,46rem)] flex-wrap items-center gap-1.5 px-3 pb-1.5 text-2xs text-muted-foreground sm:px-[var(--chat-gutter,1.5rem)]"
      data-testid="context-strip"
    >
      <span className="inline-flex items-center gap-1">
        <BookOpen className="size-3.5" /> Context
      </span>
      {injected.length === 0 && excluded.length === 0 && (
        <span data-testid="context-strip-none">none matches yet</span>
      )}
      {injected.map((d) => (
        <span
          key={d.slug}
          data-testid="context-strip-doc"
          className="inline-flex h-6 items-center gap-1 rounded-full border border-border bg-card/70 pr-1 pl-2"
          title={d.summary}
        >
          <span className="max-w-44 truncate text-foreground">{d.title}</span>
          <span className="text-3xs">{how(d)}</span>
          <button
            type="button"
            aria-label={`Leave out ${d.title}`}
            onClick={() => setContext(projectId, removeDocument(choice, d))}
            className="rounded-full p-0.5 hover:bg-accent hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      {excluded.map((d) => (
        <button
          key={d.slug}
          type="button"
          data-testid="context-strip-left-out"
          onClick={() => setContext(projectId, restoreDocument(choice, d.slug))}
          className={cn(
            "inline-flex h-6 items-center gap-1 rounded-full border border-dashed border-border px-2 line-through hover:text-foreground",
          )}
          title="Left out. Press to put it back."
        >
          {d.meta.title}
        </button>
      ))}
      <AddDocument projectId={projectId} taken={new Set(injected.map((d) => d.slug))} />
      {plan.data && injected.length > 0 && (
        <span className="ml-auto tabular-nums">about {plan.data.plan.tokens} tokens</span>
      )}
    </div>
  );
}
