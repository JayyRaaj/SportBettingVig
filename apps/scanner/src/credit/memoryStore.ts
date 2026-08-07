import type { CreditLedgerEntry, CreditStore } from "./types.js";
import { dayKey, monthKey } from "./calendar.js";

/**
 * In-memory CreditStore for tests and local dev. Phase 1's db module will
 * add a Postgres-backed implementation of the same interface that persists
 * to `credit_ledger` — CreditGuard is written against the interface only.
 */
export class MemoryCreditStore implements CreditStore {
  private entries: CreditLedgerEntry[] = [];

  async record(entry: CreditLedgerEntry): Promise<void> {
    this.entries.push(entry);
  }

  async entriesForDay(day: string): Promise<CreditLedgerEntry[]> {
    return this.entries.filter((e) => dayKey(e.calledAt) === day);
  }

  async entriesForMonth(month: string): Promise<CreditLedgerEntry[]> {
    return this.entries.filter((e) => monthKey(e.calledAt) === month);
  }
}
