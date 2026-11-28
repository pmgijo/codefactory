import type { ContextDoc } from "@codefactory/contracts";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import { useClient } from "./api";

/** Query keys of the context library views (§12.7); all start with `context`. */
export const contextKeys = {
  all: ["context"] as const,
  library: (projectId: string) => ["context", "library", projectId] as const,
  doc: (projectId: string, slug: string) => ["context", "doc", projectId, slug] as const,
  drafts: (projectId: string) => ["context", "drafts", projectId] as const,
  draft: (projectId: string, slug: string) => ["context", "draft", projectId, slug] as const,
};

/**
 * Read the context views again after a change. `gone` is the query of a document or draft that
 * no longer exists: it is dropped instead of read again, which would only answer "not found".
 */
export function refreshContext(queryClient: QueryClient, gone?: readonly unknown[]): void {
  const isGone = (key: readonly unknown[]) =>
    gone !== undefined && gone.length === key.length && gone.every((part, i) => part === key[i]);
  void queryClient.invalidateQueries({
    predicate: (query) => query.queryKey[0] === "context" && !isGone(query.queryKey),
  });
}

/**
 * Drafts waiting for review. An import adds them from its own session, with no event to tell
 * the page, so the list is read again every few seconds while it is open.
 */
export function useContextDrafts(projectId: string) {
  const client = useClient();
  return useQuery({
    queryKey: contextKeys.drafts(projectId),
    queryFn: () => client.context.drafts(projectId),
    refetchInterval: 5_000,
  });
}

export function useContextDraft(projectId: string, slug: string | null) {
  const client = useClient();
  return useQuery({
    queryKey: contextKeys.draft(projectId, slug ?? ""),
    queryFn: () => client.context.draft(projectId, slug ?? ""),
    enabled: slug !== null,
  });
}

export function useContextLibrary(projectId: string) {
  const client = useClient();
  return useQuery({
    queryKey: contextKeys.library(projectId),
    queryFn: () => client.context.library(projectId),
  });
}

export function useContextDoc(projectId: string, slug: string | null) {
  const client = useClient();
  return useQuery({
    queryKey: contextKeys.doc(projectId, slug ?? ""),
    queryFn: () => client.context.doc(projectId, slug ?? ""),
    enabled: slug !== null,
  });
}

/** Documents grouped by their top-level folder, folders in name order, top-level files first. */
export function groupByArea(docs: readonly ContextDoc[]): { area: string; docs: ContextDoc[] }[] {
  const groups = new Map<string, ContextDoc[]>();
  for (const doc of docs) {
    const area = doc.dir.split("/")[0] ?? "";
    groups.set(area, [...(groups.get(area) ?? []), doc]);
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([area, list]) => ({ area, docs: list }));
}

/** Whether a document mentions every word of the search, in its slug, title, summary or terms. */
export function matchesSearch(doc: ContextDoc, search: string): boolean {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = [doc.slug, doc.meta.title, doc.summary, ...doc.meta.tags, ...doc.meta.keywords]
    .join(" ")
    .toLowerCase();
  return words.every((w) => text.includes(w));
}

/** A slug from what a person typed: lowercase, dashes for anything else, at most two folders. */
export function slugFromInput(input: string): string {
  return input
    .split("/")
    .map((part) =>
      part
        .toLowerCase()
        .replace(/\.md$/, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, ""),
    )
    .filter(Boolean)
    .join("/");
}
