import type { DatabaseSync } from "node:sqlite";

/**
 * What the storage cleanup removes from the database (`docs/storage.md`), as SQL. Everything is
 * chosen so the app keeps working and the projections can still be rebuilt from the log:
 *
 * - **Superseded log records** older than the cutoff: every `session.updated` but each session's
 *   newest (each one is a whole copy of the session), the streamed pieces of replies
 *   (`agent.item.delta`, the finished item is recorded too), and every `agent.item.updated` that
 *   a later update or the item's completion replaces.
 * - **Transcripts**, only when asked: the transcript entries, their search index and their log
 *   records of sessions archived before the cutoff. The session itself stays listed, with its
 *   turns, cost and newest state.
 * - **Access tokens** of ended sessions, revoked over a day ago: they no longer open anything.
 */

/** Revoked access tokens are kept this long, then deleted. */
export const REVOKED_TOKEN_KEEP_MS = 24 * 3600_000;

/** Bytes a log record or transcript entry takes besides its payload (row and index), roughly. */
const ROW_OVERHEAD = 120;
/** Bytes an access token takes with its four indexes, roughly. */
const TOKEN_BYTES = 420;

/** Log records later records supersede, older than `:cutoff`. */
const SUPERSEDED = `
  SELECT seq FROM events WHERE type = 'agent.item.delta' AND ts < :cutoff
  UNION ALL
  SELECT seq FROM (
    SELECT seq, ts, row_number() OVER (PARTITION BY session_id ORDER BY seq DESC) AS rn
    FROM events WHERE type = 'session.updated'
  ) WHERE rn > 1 AND ts < :cutoff
  UNION ALL
  SELECT seq FROM (
    SELECT seq, ts, type, row_number() OVER (
      PARTITION BY session_id, json_extract(payload, '$.item.id') ORDER BY seq DESC
    ) AS rn
    FROM events WHERE type IN ('agent.item.updated', 'agent.item.completed')
  ) WHERE rn > 1 AND type = 'agent.item.updated' AND ts < :cutoff`;

/** Sessions archived before `:cutoff`, whose transcripts go when asked. */
const OLD_ARCHIVED = `SELECT id FROM sessions WHERE archived_at IS NOT NULL AND archived_at < :cutoff`;

/** All log records of those sessions but each one's newest `session.updated`. */
const TRANSCRIPT_EVENTS = `
  SELECT seq FROM (
    SELECT seq, type, row_number() OVER (PARTITION BY session_id, type ORDER BY seq DESC) AS rn
    FROM events WHERE session_id IN (${OLD_ARCHIVED})
  ) WHERE NOT (type = 'session.updated' AND rn = 1)`;

const REVOKED_TOKENS = `FROM mcp_tokens WHERE revoked_at IS NOT NULL AND revoked_at < :revokedBefore`;

export interface PruneParams {
  /** ISO time: history older than this goes. */
  cutoff: string;
  deleteTranscripts: boolean;
  /** ISO time: revoked tokens older than this go. */
  revokedBefore: string;
}

export interface PruneCounts {
  events: number;
  transcripts: number;
  items: number;
  tokens: number;
  /** Bytes the records take, roughly (without unused space already in the file). */
  bytes: number;
}

type Row = Record<string, unknown>;
const num = (row: Row | undefined, key: string) => Number(row?.[key] ?? 0);

/** The log records a cleanup removes, as one query (a set of seqs). */
function eventsQuery(p: PruneParams): string {
  return p.deleteTranscripts ? `${SUPERSEDED} UNION ${TRANSCRIPT_EVENTS}` : SUPERSEDED;
}

/** What a cleanup with `p` would remove, without changing anything. */
export function countPrune(db: DatabaseSync, p: PruneParams): PruneCounts {
  const params = { cutoff: p.cutoff };
  const events = db
    .prepare(
      `SELECT count(*) AS n, coalesce(sum(length(payload)), 0) AS b FROM events
       WHERE seq IN (${eventsQuery(p)})`,
    )
    .get(params);
  const items = p.deleteTranscripts
    ? db
        .prepare(
          `SELECT count(*) AS n, count(DISTINCT session_id) AS s,
             coalesce(sum(length(data)), 0) AS b
           FROM items WHERE session_id IN (${OLD_ARCHIVED})`,
        )
        .get(params)
    : undefined;
  const search = p.deleteTranscripts
    ? db
        .prepare(
          `SELECT coalesce(sum(length(text)), 0) AS b FROM item_search
           WHERE session_id IN (${OLD_ARCHIVED})`,
        )
        .get(params)
    : undefined;
  const tokens = num(
    db.prepare(`SELECT count(*) AS n ${REVOKED_TOKENS}`).get({ revokedBefore: p.revokedBefore }),
    "n",
  );
  const eventCount = num(events, "n");
  const itemCount = num(items, "n");
  return {
    events: eventCount,
    transcripts: num(items, "s"),
    items: itemCount,
    tokens,
    bytes:
      num(events, "b") +
      eventCount * ROW_OVERHEAD +
      num(items, "b") +
      itemCount * ROW_OVERHEAD +
      // The search index holds the text about twice (the table and its trigram index).
      num(search, "b") * 2 +
      tokens * TOKEN_BYTES,
  };
}

/** Remove what `countPrune` counts, in one transaction. Returns what was removed. */
export function prune(db: DatabaseSync, p: PruneParams): Omit<PruneCounts, "bytes"> {
  const params = { cutoff: p.cutoff };
  db.exec("BEGIN IMMEDIATE");
  try {
    let items = 0;
    let transcripts = 0;
    if (p.deleteTranscripts) {
      transcripts = num(
        db
          .prepare(
            `SELECT count(DISTINCT session_id) AS n FROM items WHERE session_id IN (${OLD_ARCHIVED})`,
          )
          .get(params),
        "n",
      );
      // The search index's triggers keep its full-text table in step.
      db.prepare(`DELETE FROM item_search WHERE session_id IN (${OLD_ARCHIVED})`).run(params);
      items = Number(
        db.prepare(`DELETE FROM items WHERE session_id IN (${OLD_ARCHIVED})`).run(params).changes,
      );
    }
    const events = Number(
      db.prepare(`DELETE FROM events WHERE seq IN (${eventsQuery(p)})`).run(params).changes,
    );
    const tokens = Number(
      db.prepare(`DELETE ${REVOKED_TOKENS}`).run({ revokedBefore: p.revokedBefore }).changes,
    );
    db.exec("COMMIT");
    return { events, transcripts, items, tokens };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** Delete revoked access tokens older than `revokedBefore` (the daily tidy-up, always on). */
export function pruneRevokedTokens(db: DatabaseSync, revokedBefore: string): number {
  return Number(db.prepare(`DELETE ${REVOKED_TOKENS}`).run({ revokedBefore }).changes);
}

/** Which part of the storage screen a table or index belongs to. */
function partOf(table: string): "log" | "transcripts" | "search" | "tokens" | "other" {
  if (table === "events") return "log";
  if (table === "items") return "transcripts";
  if (table.startsWith("item_search")) return "search";
  if (table === "mcp_tokens") return "tokens";
  return "other";
}

/** The space each part takes, its record count, and the unused space in the file. */
export function measure(db: DatabaseSync): {
  parts: { id: string; bytes: number; rows: number | null }[];
} {
  const owner = new Map<string, string>();
  for (const r of db.prepare("SELECT name, tbl_name FROM sqlite_schema").all() as Row[]) {
    owner.set(String(r.name), String(r.tbl_name));
  }
  const bytes = new Map<string, number>();
  const stats = db.prepare("SELECT name, pgsize FROM dbstat WHERE aggregate = TRUE").all() as Row[];
  for (const r of stats) {
    const name = String(r.name);
    const part = partOf(owner.get(name) ?? name);
    bytes.set(part, (bytes.get(part) ?? 0) + num(r, "pgsize"));
  }
  const count = (table: string) => num(db.prepare(`SELECT count(*) AS n FROM ${table}`).get(), "n");
  const pageSize = num(db.prepare("PRAGMA page_size").get() as Row, "page_size");
  const free = num(db.prepare("PRAGMA freelist_count").get() as Row, "freelist_count");
  return {
    parts: [
      { id: "log", bytes: bytes.get("log") ?? 0, rows: count("events") },
      { id: "transcripts", bytes: bytes.get("transcripts") ?? 0, rows: count("items") },
      { id: "search", bytes: bytes.get("search") ?? 0, rows: count("item_search") },
      { id: "tokens", bytes: bytes.get("tokens") ?? 0, rows: count("mcp_tokens") },
      { id: "other", bytes: bytes.get("other") ?? 0, rows: null },
      { id: "unused", bytes: free * pageSize, rows: null },
    ],
  };
}

/** Unused space already in the file, freed by compacting it. */
export function unusedBytes(db: DatabaseSync): number {
  const pageSize = num(db.prepare("PRAGMA page_size").get() as Row, "page_size");
  return num(db.prepare("PRAGMA freelist_count").get() as Row, "freelist_count") * pageSize;
}
