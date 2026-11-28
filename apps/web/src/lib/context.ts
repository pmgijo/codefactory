import {
  type ContextDoc,
  type ContextImportState,
  type EventEnvelope,
  isActiveImportState,
} from "@codefactory/contracts";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import { useClient } from "./api";

/** Query keys of the context library views (§12.7); all start with `context`. */
export const contextKeys = {
  all: ["context"] as const,
  library: (projectId: string) => ["context", "library", projectId] as const,
  doc: (projectId: string, slug: string) => ["context", "doc", projectId, slug] as const,
  drafts: (projectId: string) => ["context", "drafts", projectId] as const,
  draft: (projectId: string, slug: string) => ["context", "draft", projectId, slug] as const,
  imports: (projectId: string) => ["context", "imports", projectId] as const,
  import: (projectId: string, importId: string) =>
    ["context", "import", projectId, importId] as const,
};

/**
 * A site import changed (`context.import.updated`): its views and the project's drafts are read
 * again, so the import view and To review follow it live. Open documents and their editors are
 * left alone.
 */
export function invalidateContextImports(queryClient: QueryClient, env: EventEnvelope): void {
  if (env.type !== "context.import.updated") return;
  const projectId = env.payload.import.projectId;
  for (const key of [
    contextKeys.imports(projectId),
    contextKeys.import(projectId, env.payload.import.id),
    contextKeys.drafts(projectId),
  ]) {
    void queryClient.invalidateQueries({ queryKey: key });
  }
}

/** How often an open import view reads again while agents work: their spend arrives without an event. */
export const IMPORT_BUSY_REFRESH_MS = 15_000;

const busy = (state: ContextImportState | undefined) =>
  state !== undefined && isActiveImportState(state);

/** A project's imports, newest first; kept current by events, and polled while one is running. */
export function useContextImports(projectId: string) {
  const client = useClient();
  return useQuery({
    queryKey: contextKeys.imports(projectId),
    queryFn: () => client.context.imports(projectId),
    refetchInterval: (query) =>
      query.state.data?.imports.some((i) => busy(i.state)) ? IMPORT_BUSY_REFRESH_MS : false,
  });
}

/** One import with what it cost; kept current by events, and polled while it is running. */
export function useContextImport(projectId: string, importId: string) {
  const client = useClient();
  return useQuery({
    queryKey: contextKeys.import(projectId, importId),
    queryFn: () => client.context.importView(projectId, importId),
    refetchInterval: (query) =>
      busy(query.state.data?.import.state) ? IMPORT_BUSY_REFRESH_MS : false,
  });
}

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
 * Drafts waiting for review. An import adds one as its check ends, which arrives as an event
 * (`invalidateContextImports`); a slow poll also catches a file somebody put there by hand.
 */
export function useContextDrafts(projectId: string) {
  const client = useClient();
  return useQuery({
    queryKey: contextKeys.drafts(projectId),
    queryFn: () => client.context.drafts(projectId),
    refetchInterval: 60_000,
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
