import type { ContextChoiceInit, ContextPlanEntry } from "@codefactory/contracts";

/**
 * Edits to the documents a new session's first message carries (§12.7), as the New session
 * strip makes them. A choice is two lists over the selector's pick, so each edit keeps them
 * consistent: nothing is in both, and undoing an edit leaves no trace of it.
 */

const without = (list: readonly string[] | undefined, slug: string): string[] =>
  (list ?? []).filter((s) => s !== slug);

/** Take a document out of the message. One a person had added just goes back to not added. */
export function removeDocument(
  choice: ContextChoiceInit | undefined,
  entry: Pick<ContextPlanEntry, "slug" | "reason">,
): ContextChoiceInit {
  const include = without(choice?.include, entry.slug);
  const exclude =
    entry.reason === "added"
      ? (choice?.exclude ?? [])
      : [...without(choice?.exclude, entry.slug), entry.slug];
  return { include, exclude };
}

/** Put a document the person took out back to what the selector chose. */
export function restoreDocument(
  choice: ContextChoiceInit | undefined,
  slug: string,
): ContextChoiceInit {
  return { include: choice?.include ?? [], exclude: without(choice?.exclude, slug) };
}

/** Add a document the message doesn't mention. One the person took out is restored instead. */
export function addDocument(
  choice: ContextChoiceInit | undefined,
  slug: string,
): ContextChoiceInit {
  const exclude = without(choice?.exclude, slug);
  const include = [...without(choice?.include, slug), slug];
  return { include, exclude };
}

/** The choice to send with the start: left out when it changes nothing. */
export function startChoice(choice: ContextChoiceInit | undefined): ContextChoiceInit | undefined {
  return choice && ((choice.include?.length ?? 0) > 0 || (choice.exclude?.length ?? 0) > 0)
    ? choice
    : undefined;
}
