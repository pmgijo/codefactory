import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, ShieldAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CodeEditor, MultiFileDiff } from "@/components/on-demand";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useClient } from "@/lib/api";
import { contextKeys, refreshContext, useContextDraft } from "@/lib/context";
import { useDebouncedValue } from "@/lib/search";
import { useResolvedTheme } from "@/stores/theme";
import { DraftCheckBanner } from "./draft-check";

/**
 * Review one draft an import proposed (§12.7): its text, editable, with its source and, for an
 * update, what it would change. Approve moves it into the library as edited; Reject deletes it.
 * Until then no agent sees it.
 */
export function ContextDraftReview({
  projectId,
  slug,
  dir,
  libraryDir,
  onDone,
}: {
  projectId: string;
  slug: string;
  /** The drafts folder, relative to the project. */
  dir: string;
  libraryDir: string;
  /** Called after a decision, with the approved document's slug or null for a rejection. */
  onDone: (approved: string | null) => void;
}) {
  const client = useClient();
  const queryClient = useQueryClient();
  const theme = useResolvedTheme();
  const { data, error } = useContextDraft(projectId, slug);
  const [draft, setDraft] = useState<string | null>(null);
  const [showChanges, setShowChanges] = useState(false);
  const saved = data?.contents.replace(/\r\n/g, "\n");
  useEffect(() => setDraft(saved ?? null), [saved]);
  const settled = useDebouncedValue(draft ?? "", 250);
  const preview = useQuery({
    queryKey: ["context", "preview", projectId, settled],
    queryFn: () => client.context.preview(projectId, settled),
    enabled: draft !== null,
    placeholderData: (previous) => previous,
  });
  // Either decision removes the draft, so its own query isn't read again.
  const refresh = () => refreshContext(queryClient, contextKeys.draft(projectId, slug));
  const approve = useMutation({
    mutationFn: () => client.context.approveDraft(projectId, slug, draft ?? undefined),
    onSuccess: (res) => {
      toast.success("Approved and added to the library", {
        description: `${libraryDir}/${res.doc.slug}.md: commit it to share it`,
      });
      refresh();
      onDone(res.doc.slug);
    },
    onError: (e) => toast.error("Couldn't approve the draft", { description: e.message }),
  });
  const reject = useMutation({
    mutationFn: () => client.context.rejectDraft(projectId, slug),
    onSuccess: () => {
      toast.success("Draft rejected");
      refresh();
      onDone(null);
    },
    onError: (e) => toast.error("Couldn't reject the draft", { description: e.message }),
  });

  if (error) return <div className="p-6 text-sm text-muted-foreground">{error.message}</div>;
  if (!data || draft === null) return <Skeleton className="m-6 h-64 rounded-xl" />;
  const problem = preview.data && !preview.data.meta ? preview.data.problem : null;
  const source = preview.data?.meta?.sourceUrl ?? data.draft.meta.sourceUrl;
  // The ground-truth survey (§12.8) writes from the codebase, not a website.
  const survey = !source && slug.startsWith("ground-truth/");
  const busy = approve.isPending || reject.isPending;
  const name = `${slug.split("/").at(-1)}.md`;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="context-draft-review">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-1.5">
        <span className="rounded bg-status-waiting/12 px-1.5 py-px text-3xs text-status-waiting">
          {data.draft.replaces ? "Proposed update" : "Proposed document"}
        </span>
        <code className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground">
          {dir}/{slug}.md
        </code>
        {data.current !== null && (
          <Button size="sm" variant="ghost" onClick={() => setShowChanges((v) => !v)}>
            {showChanges ? "Edit draft" : "Show changes"}
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => reject.mutate()}>
          <X /> Reject
        </Button>
        <Button
          size="sm"
          disabled={busy || problem !== null || !preview.data}
          title={problem ?? undefined}
          onClick={() => approve.mutate()}
        >
          <Check /> {approve.isPending ? "Approving…" : "Approve"}
        </Button>
      </div>
      <div className="flex shrink-0 items-start gap-2 border-b border-status-waiting/25 bg-status-waiting/[0.06] px-4 py-2 text-2xs">
        <ShieldAlert className="mt-px size-3.5 shrink-0 text-status-waiting" />
        <span>
          {survey
            ? "The ground-truth surveyor wrote this from the codebase. Check it against the files under Sources before you approve: once approved, agents follow it."
            : "An agent wrote this from a website. Check it against the source before you approve: once approved, agents follow it."}{" "}
          {source && (
            <a
              href={source}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              Open the source <ExternalLink className="size-3" />
            </a>
          )}
        </span>
      </div>
      <DraftCheckBanner projectId={projectId} check={data.draft.check} />
      {problem && (
        <p className="border-b border-status-failed/30 bg-status-failed/[0.06] px-4 py-2 text-2xs whitespace-pre-wrap text-status-failed">
          {problem}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-auto scroll-thin">
        {showChanges && data.current !== null ? (
          <MultiFileDiff
            oldFile={{ name, contents: data.current }}
            newFile={{ name, contents: draft }}
            options={{
              theme: { dark: "pierre-dark", light: "pierre-light" },
              themeType: theme,
              diffStyle: "unified",
              overflow: "wrap",
              disableFileHeader: true,
            }}
          />
        ) : (
          <CodeEditor
            docKey={`context-draft-${projectId}-${slug}`}
            path={name}
            value={draft}
            onChange={setDraft}
          />
        )}
      </div>
    </div>
  );
}
