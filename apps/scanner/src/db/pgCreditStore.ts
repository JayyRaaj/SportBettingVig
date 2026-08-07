import { and, asc, gte, lt } from "drizzle-orm";
import type { Db } from "./client.js";
import { creditLedger } from "./schema.js";
import type { CreditLedgerEntry, CreditStore } from "../credit/types.js";
import { dayKeyRange, monthKeyRange } from "../credit/calendar.js";

/** Postgres-backed CreditStore, persisting to `credit_ledger` (prompt.md "Data model"). */
export class PgCreditStore implements CreditStore {
  constructor(private readonly db: Db) {}

  async record(entry: CreditLedgerEntry): Promise<void> {
    await this.db.insert(creditLedger).values({
      calledAt: entry.calledAt,
      endpoint: entry.endpoint,
      sportKey: entry.sportKey,
      creditsCharged: entry.creditsCharged,
      requestsRemainingHeader: entry.requestsRemainingHeader,
      dailyRunningTotal: entry.dailyRunningTotal,
    });
  }

  async entriesForDay(dayKey: string): Promise<CreditLedgerEntry[]> {
    const { start, end } = dayKeyRange(dayKey);
    return this.entriesInRange(start, end);
  }

  async entriesForMonth(monthKey: string): Promise<CreditLedgerEntry[]> {
    const { start, end } = monthKeyRange(monthKey);
    return this.entriesInRange(start, end);
  }

  private async entriesInRange(start: Date, end: Date): Promise<CreditLedgerEntry[]> {
    const rows = await this.db
      .select()
      .from(creditLedger)
      .where(and(gte(creditLedger.calledAt, start), lt(creditLedger.calledAt, end)))
      .orderBy(asc(creditLedger.calledAt));

    return rows.map((row) => ({
      calledAt: row.calledAt,
      endpoint: row.endpoint,
      sportKey: row.sportKey,
      creditsCharged: row.creditsCharged,
      requestsRemainingHeader: row.requestsRemainingHeader,
      dailyRunningTotal: row.dailyRunningTotal,
    }));
  }
}
