import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { type EventOf, StudioDoc, StudioParity } from "@codefactory/contracts";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../db/client";
import { events } from "../../db/schema-core";
import { studioAnswers, studioDocs } from "../../db/schema-studio";
import type { Tx } from "../../events/projection-db";
import type { EventStore } from "../../events/store";
import { writeFileAtomicSync } from "../../replace-file";
import { parseRepairing } from "./repair";

/** Project a Product Studio record's event inside the append transaction. */
export function applyStudioProjection(tx: Tx, e: EventOf<"studio.doc.updated">): void {
  const doc = e.payload.doc;
  const row = { projectId: doc.projectId, doc, updatedAt: doc.updatedAt };
  tx.insert(studioDocs)
    .values(row)
    .onConflictDoUpdate({ target: studioDocs.projectId, set: row })
    .run();
}

/**
 * The working data a record carries: runs with their debates, the evidence, the code's unit
 * profiles and its current-state map. It changes many times a minute while Studio works and can
 * be read again from the sources and the code, so it is kept in one file per project in the data
 * folder, not in the event log. Removing the project removes the file.
 */
const WORK = [
  "scans",
  "evidence",
  "codeEvidence",
  "appProfiles",
  "codebase",
  "outline",
  "areaWork",
] as const;
type Work = Pick<StudioDoc, (typeof WORK)[number]>;

const ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Product Studio records. The decisions (vision draft, sources, the map, the changes to review,
 * brainstorms, signals, legacy scans) are written as `studio.doc.updated` events and read from
 * the `studio_docs` projection, and an event is appended only when they changed. The working data
 * lives in `<workDir>/<projectId>.json`. What agents answered when they read code is kept in
 * `studio_answers`, so code that hasn't changed is never read twice.
 */
export class StudioStore {
  /** The decisions last written, per project, so an unchanged record appends no event. */
  private readonly lastRecord = new Map<string, string>();

  constructor(
    private readonly db: Db,
    private readonly events: EventStore,
    private readonly workDir: string | null = null,
  ) {}

  find(projectId: string): StudioDoc | undefined {
    const row = this.db.select().from(studioDocs).where(eq(studioDocs.projectId, projectId)).get();
    if (!row) return undefined;
    // A record written before the split still holds its working data; the file wins once it exists.
    return parseRepairing(StudioDoc, { ...row.doc, ...this.readWork(projectId) }).value;
  }

  save(doc: StudioDoc): StudioDoc {
    // One over-long line an agent wrote is cut to its limit, not a reason to lose the record.
    const parsed = parseRepairing(StudioDoc, doc).value;
    const work = Object.fromEntries(WORK.map((k) => [k, parsed[k]])) as Work;
    if (this.workDir) this.writeWork(parsed.projectId, work);
    const record = this.workDir
      ? StudioDoc.parse({
          ...parsed,
          scans: [],
          evidence: [],
          codeEvidence: null,
          appProfiles: [],
          codebase: null,
          outline: null,
          areaWork: [],
        })
      : parsed;
    const key = JSON.stringify({ ...record, updatedAt: "" });
    if (this.lastRecord.get(parsed.projectId) !== key) {
      this.lastRecord.set(parsed.projectId, key);
      this.events.append([
        { type: "studio.doc.updated", sessionId: null, payload: { doc: record } },
      ]);
    }
    return parsed;
  }

  /**
   * The compares in earlier records of the project, newest first, `limit` records before `before`
   * (an event sequence number; null for the newest). Read from the event log, which keeps every
   * record written.
   */
  pastParity(
    projectId: string,
    before: number | null,
    limit: number,
  ): { seq: number; parity: StudioParity[] }[] {
    const rows = this.db
      .select({
        seq: events.seq,
        parity: sql<string | null>`json_extract(${events.payload}, '$.doc.parity')`,
      })
      .from(events)
      .where(
        and(
          eq(events.type, "studio.doc.updated"),
          sql`json_extract(${events.payload}, '$.doc.projectId') = ${projectId}`,
          before === null ? undefined : lt(events.seq, before),
        ),
      )
      .orderBy(desc(events.seq))
      .limit(limit)
      .all();
    return rows.map((r) => {
      let parity: StudioParity[] = [];
      try {
        const got = z.array(StudioParity).safeParse(JSON.parse(r.parity ?? "[]"));
        if (got.success) parity = got.data;
      } catch {
        parity = [];
      }
      return { seq: r.seq, parity };
    });
  }

  /** Bytes the project's working data file takes. */
  workBytes(projectId: string): number {
    const file = this.file(projectId);
    try {
      return file && existsSync(file) ? statSync(file).size : 0;
    } catch {
      return 0;
    }
  }

  /** Bytes of the record of decisions, as last written. */
  recordBytes(projectId: string): number {
    const row = this.db.select().from(studioDocs).where(eq(studioDocs.projectId, projectId)).get();
    return row ? JSON.stringify(row.doc).length : 0;
  }

  /** Delete the project's working data file. */
  removeWork(projectId: string): void {
    const file = this.file(projectId);
    if (file) rmSync(file, { force: true });
  }

  /**
   * What an agent answered to exactly this before, or undefined. The key is a fingerprint of the
   * whole request, the code in it included, so what is saved is never older than the code.
   */
  answer(projectId: string, key: string): unknown {
    const row = this.db
      .select()
      .from(studioAnswers)
      .where(and(eq(studioAnswers.projectId, projectId), eq(studioAnswers.key, key)))
      .get();
    if (!row) return undefined;
    const today = new Date().toISOString().slice(0, 10);
    if (row.usedOn !== today)
      this.db
        .update(studioAnswers)
        .set({ usedOn: today })
        .where(and(eq(studioAnswers.projectId, projectId), eq(studioAnswers.key, key)))
        .run();
    return row.answer;
  }

  keepAnswer(projectId: string, key: string, job: string, answer: unknown): void {
    const row = { projectId, key, job, answer, usedOn: new Date().toISOString().slice(0, 10) };
    this.db
      .insert(studioAnswers)
      .values(row)
      .onConflictDoUpdate({ target: [studioAnswers.projectId, studioAnswers.key], set: row })
      .run();
  }

  /** Drop a project's saved answers: all of them, or those unused since a day (`YYYY-MM-DD`). */
  forgetAnswers(projectId: string, unusedSince?: string): void {
    this.db
      .delete(studioAnswers)
      .where(
        and(
          eq(studioAnswers.projectId, projectId),
          unusedSince ? lt(studioAnswers.usedOn, unusedSince) : undefined,
        ),
      )
      .run();
  }

  private file(projectId: string): string | null {
    return this.workDir && ID.test(projectId) ? join(this.workDir, `${projectId}.json`) : null;
  }

  private readWork(projectId: string): Partial<Work> {
    const file = this.file(projectId);
    if (!file || !existsSync(file)) return {};
    try {
      return JSON.parse(readFileSync(file, "utf8")) as Partial<Work>;
    } catch {
      return {};
    }
  }

  private writeWork(projectId: string, work: Work): void {
    const file = this.file(projectId);
    if (!this.workDir || !file) return;
    mkdirSync(this.workDir, { recursive: true, mode: 0o700 });
    writeFileAtomicSync(file, JSON.stringify(work), { encoding: "utf8", mode: 0o600 });
  }
}
