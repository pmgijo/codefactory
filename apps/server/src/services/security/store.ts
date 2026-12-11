import type { SecurityFindingRef, SecurityReport } from "@codefactory/contracts";
import { and, desc, eq, gte } from "drizzle-orm";
import type { Db } from "../../db/client";
import { securityFixes, securityReports } from "../../db/schema";

/** A project's last report, and the links it was read under. */
export interface StoredReport {
  key: string;
  report: SecurityReport;
}

/** A session the Security tab's Fix button started, and the findings it took. */
export interface SecurityFixRecord {
  sessionId: string;
  projectId: string;
  findings: SecurityFindingRef[];
  startedAt: string;
}

/**
 * Where the security service keeps each project's last report and the Fix button's sessions
 * (`schema-security.ts`). In memory when no database is given (tests of the readers alone).
 */
export interface SecurityStorePort {
  report(projectId: string): StoredReport | null;
  saveReport(projectId: string, stored: StoredReport): void;
  /** Forget every stored report: the next read asks the tools again (new credentials). */
  forgetReports(): void;
  addFix(fix: SecurityFixRecord): void;
  /** The project's Fix-button sessions started since `since` (ISO), newest first. */
  fixes(projectId: string, since: string): SecurityFixRecord[];
}

export class SecurityStore implements SecurityStorePort {
  constructor(private readonly db: Db) {}

  report(projectId: string): StoredReport | null {
    const row = this.db
      .select()
      .from(securityReports)
      .where(eq(securityReports.projectId, projectId))
      .get();
    return row ? { key: row.key, report: row.report } : null;
  }

  saveReport(projectId: string, stored: StoredReport): void {
    const row = {
      projectId,
      key: stored.key,
      report: stored.report,
      fetchedAt: stored.report.fetchedAt,
    };
    this.db
      .insert(securityReports)
      .values(row)
      .onConflictDoUpdate({ target: securityReports.projectId, set: row })
      .run();
  }

  forgetReports(): void {
    this.db.delete(securityReports).run();
  }

  addFix(fix: SecurityFixRecord): void {
    this.db.insert(securityFixes).values(fix).onConflictDoNothing().run();
  }

  fixes(projectId: string, since: string): SecurityFixRecord[] {
    return this.db
      .select()
      .from(securityFixes)
      .where(and(eq(securityFixes.projectId, projectId), gte(securityFixes.startedAt, since)))
      .orderBy(desc(securityFixes.startedAt))
      .all();
  }
}

/** The store without a database: what a process keeps until it ends. */
export class MemorySecurityStore implements SecurityStorePort {
  private readonly reports = new Map<string, StoredReport>();
  private readonly fixList: SecurityFixRecord[] = [];

  report(projectId: string): StoredReport | null {
    return this.reports.get(projectId) ?? null;
  }
  saveReport(projectId: string, stored: StoredReport): void {
    this.reports.set(projectId, stored);
  }
  forgetReports(): void {
    this.reports.clear();
  }
  addFix(fix: SecurityFixRecord): void {
    if (!this.fixList.some((f) => f.sessionId === fix.sessionId)) this.fixList.push(fix);
  }
  fixes(projectId: string, since: string): SecurityFixRecord[] {
    return this.fixList
      .filter((f) => f.projectId === projectId && f.startedAt >= since)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
}
