import {
  type FactoryItem,
  HOLDOUT_DIR,
  HOLDOUT_FILE_MAX_CHARS,
  HOLDOUT_MAX_FILES,
  type ReviewVerdict,
} from "@codefactory/contracts";

/**
 * Holdout checks in the reviewer's brief and in what the author is told (`factory-holdout.ts`):
 * the reviewer writes and runs acceptance tests of its own, CodeFactory keeps them, and the author
 * only ever hears which criterion failed and what was seen.
 */

/** The kept tests, for a reviewer to put back before it runs them. */
function keptFiles(item: FactoryItem): string {
  const kept = item.holdout;
  if (!kept || kept.files.length === 0) return "";
  return [
    `Earlier reviews of this work wrote these holdout tests. Put each back under \`${HOLDOUT_DIR}/\` exactly as given and run them again first${kept.command ? ` (they ran with \`${kept.command}\`)` : ""}; then add or fix tests for anything they miss.`,
    ...kept.files.map((f) =>
      [`<holdout-file path="${f.path}">`, f.content, "</holdout-file>"].join("\n"),
    ),
  ].join("\n");
}

/** The holdout part of a whole review's brief, while the project's holdout checks are on. */
export function holdoutReviewBlock(item: FactoryItem): string {
  return [
    "**Holdout checks** are on for this project. Besides reviewing the change:",
    `1. Write acceptance tests of your own for the numbered criteria above, from the issue, the spec and the criteria, not from the author's tests. Put them under \`${HOLDOUT_DIR}/\` at the root of your worktree (at most ${HOLDOUT_MAX_FILES} files, ${HOLDOUT_FILE_MAX_CHARS.toLocaleString("en-US")} characters each), using the project's own test runner where you can. Test behaviour a person would see, through the code's public surface.`,
    "2. Run them against the change and note, per criterion, whether it passed.",
    `3. Delete \`${HOLDOUT_DIR}/\` before you submit. Never commit, push or stage it; the author must not see it.`,
    "4. Send `holdout` with your verdict: `results` with one entry per criterion (`criterion` is its number above; `passed: null` with a note when a criterion can't be tested this way), `files` with each test file's path (relative to the folder) and content, and the `command` that ran them.",
    "A failed holdout check means `request_changes`; an `approve` with one is refused. In `summary` and each result's `note`, say what the test checked and what it saw, but never quote the test's code or name its file: the author is told only which criterion failed and why.",
    keptFiles(item),
  ]
    .filter((l) => l !== "")
    .join("\n");
}

/** The holdout part of a re-review request: run the kept tests again on the new head. */
export function holdoutReReview(item: FactoryItem): string {
  const files = keptFiles(item);
  return files
    ? `Holdout checks are still on: ${files}\nSend \`holdout\` with your fresh verdict, delete \`${HOLDOUT_DIR}/\` before you submit, and don't quote the tests.`
    : `Holdout checks are still on: write and run your own acceptance tests under \`${HOLDOUT_DIR}/\` as in your first brief, send \`holdout\` with your verdict, and delete the folder before you submit.`;
}

/** What the author hears of failed holdout checks: the criterion and what was seen, never the test. */
export function holdoutFailures(item: FactoryItem, verdict: ReviewVerdict | null): string[] {
  const failed = verdict?.holdout?.results.filter((r) => r.passed === false) ?? [];
  return failed.map((r) => {
    const text = item.acceptanceCriteria[r.criterion - 1];
    return `- Holdout check failed for criterion ${r.criterion}${text ? ` (${text})` : ""}${r.note ? `: ${r.note}` : ""}. The reviewer's test is kept from you on purpose: make the behaviour right, not the test pass.`;
  });
}
