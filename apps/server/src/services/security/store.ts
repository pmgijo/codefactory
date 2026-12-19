import type { SecurityReport } from "@codefactory/contracts";
import { eq } from "drizzle-orm";
import type { Db } from "../../db/client";
import { securityReports } from "../../db/schema";

/** A project's last report, and the links it was read under. */
export interface StoredReport {
  key: string;
  report: SecurityReport;
}

/**
 * Where the security service keeps each project's last report (`schema-security.ts`), so the
 * Security tab shows it after a restart without asking the tools again.
 */
export interface SecurityReportStore {
  get(projectId: string): StoredReport | null;
  save(projectId: string, stored: StoredReport): void;
  /** Forget every stored report: the next read asks the tools again (new credentials). */
  forgetAll(): void;
}

export class DbSecurityReportStore implements SecurityReportStore {
  constructor(private readonly db: Db) {}

  get(projectId: string): StoredReport | null {
    const row = this.db
      .select()
      .from(securityReports)
      .where(eq(securityReports.projectId, projectId))
      .get();
    return row ? { key: row.key, report: row.report } : null;
  }

  save(projectId: string, stored: StoredReport): void {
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

  forgetAll(): void {
    this.db.delete(securityReports).run();
  }
}
