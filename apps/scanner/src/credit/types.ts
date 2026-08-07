// Mirrors the `credit_ledger` table (see prompt.md "Data model"). The real
// Postgres-backed store lives in src/db and implements CreditStore the same
// way MemoryCreditStore does, so CreditGuard never has to know which one it's
// talking to.

export type CallReason = "discovery" | "poll" | "closing_capture";

export interface CreditLedgerEntry {
  calledAt: Date;
  endpoint: string;
  sportKey: string | null;
  creditsCharged: number;
  requestsRemainingHeader: number | null;
  dailyRunningTotal: number;
}

export interface CreditStore {
  record(entry: CreditLedgerEntry): Promise<void>;
  entriesForDay(dayKey: string): Promise<CreditLedgerEntry[]>;
  entriesForMonth(monthKey: string): Promise<CreditLedgerEntry[]>;
}

export interface CreditGuardConfig {
  /** Total credits this process may spend in a calendar day (UTC). */
  dailyCeiling: number;
  /**
   * Credits carved out of dailyCeiling that ordinary poll/discovery calls
   * cannot touch — reserved so a closing-line capture never gets refused
   * because routine polling burned the whole day's budget first.
   */
  closingReserve: number;
  /** Current tier's monthly credit quota (500 free / 20000 paid), used to
   * sanity-check the `x-requests-remaining` header against our own count. */
  monthlyQuota: number;
}

export interface BudgetCheck {
  allowed: boolean;
  reason?: string;
}

export interface BurnRate {
  todayCredits: number;
  monthCreditsSoFar: number;
  dailyAverage: number;
  projectedMonthEnd: number;
}

export interface Logger {
  warn(message: string): void;
  info(message: string): void;
}
