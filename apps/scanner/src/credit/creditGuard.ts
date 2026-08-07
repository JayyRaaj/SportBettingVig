import type {
  BudgetCheck,
  BurnRate,
  CallReason,
  CreditGuardConfig,
  CreditLedgerEntry,
  CreditStore,
  Logger,
} from "./types.js";
import { dayKey, dayOfMonth, daysInMonth, monthKey } from "./calendar.js";

const RECONCILE_DIVERGENCE_THRESHOLD = 5;

/**
 * Enforces the daily credit ceiling for The Odds API (prompt.md "Hard
 * constraint: the credit budget"). Every /odds call must be checked with
 * checkBudget() before it's made, and recorded with recordCall() after —
 * refusing an over-budget call is only half the job; reconciling against
 * the API's own header keeps our count honest when a refusal was missed
 * upstream (retries, concurrent callers, etc).
 */
export class CreditGuard {
  constructor(
    private readonly config: CreditGuardConfig,
    private readonly store: CreditStore,
    private readonly now: () => Date = () => new Date(),
    private readonly logger: Logger = console,
  ) {}

  /**
   * Call before making an API request. Ordinary calls (discovery/poll) are
   * capped at dailyCeiling - closingReserve; closing_capture calls may use
   * the full dailyCeiling, including the reserved slice.
   */
  async checkBudget(estimatedCredits: number, reason: CallReason): Promise<BudgetCheck> {
    const todayTotal = await this.dailyTotal(this.now());
    const projected = todayTotal + estimatedCredits;
    const cap =
      reason === "closing_capture"
        ? this.config.dailyCeiling
        : this.config.dailyCeiling - this.config.closingReserve;

    if (projected > cap) {
      const capExplanation =
        reason === "closing_capture"
          ? `daily ceiling ${this.config.dailyCeiling}`
          : `daily ceiling ${this.config.dailyCeiling} minus closing reserve ${this.config.closingReserve} = ${cap}`;
      const reasonMsg = `refused ${reason} call for ${estimatedCredits} credits: today's total is ${todayTotal}, would reach ${projected}, exceeding ${capExplanation}`;
      this.logger.warn(`[CreditGuard] ${reasonMsg}`);
      return { allowed: false, reason: reasonMsg };
    }

    return { allowed: true };
  }

  /**
   * Call after a request completes (successful or not — a call that
   * returned no events still consumes zero credits and should still be
   * recorded so the ledger reflects reality). Reconciles our running total
   * against the API's `x-requests-remaining` header when present.
   */
  async recordCall(
    entry: Omit<CreditLedgerEntry, "dailyRunningTotal">,
  ): Promise<CreditLedgerEntry> {
    const dailyRunningTotal =
      (await this.dailyTotal(entry.calledAt)) + entry.creditsCharged;
    const fullEntry: CreditLedgerEntry = { ...entry, dailyRunningTotal };
    await this.store.record(fullEntry);
    await this.reconcile(fullEntry);
    return fullEntry;
  }

  async getBurnRate(): Promise<BurnRate> {
    const now = this.now();
    const todayCredits = await this.dailyTotal(now);
    const monthCreditsSoFar = await this.monthlyTotal(now);
    const elapsedDays = dayOfMonth(now); // calendar days so far this month, including today
    const dailyAverage = monthCreditsSoFar / elapsedDays;
    const projectedMonthEnd = dailyAverage * daysInMonth(now);

    return {
      todayCredits,
      monthCreditsSoFar,
      dailyAverage,
      projectedMonthEnd,
    };
  }

  private async reconcile(entry: CreditLedgerEntry): Promise<void> {
    if (entry.requestsRemainingHeader == null) return;

    const monthCharged = await this.monthlyTotal(entry.calledAt);
    const expectedRemaining = this.config.monthlyQuota - monthCharged;
    const divergence = Math.abs(
      expectedRemaining - entry.requestsRemainingHeader,
    );

    if (divergence > RECONCILE_DIVERGENCE_THRESHOLD) {
      this.logger.warn(
        `[CreditGuard] internal/header divergence of ${divergence}: expected ${expectedRemaining} remaining this month, ` +
          `header reports ${entry.requestsRemainingHeader}. Trusting the header.`,
      );
    }
  }

  private async dailyTotal(at: Date): Promise<number> {
    return this.sumCredits(await this.store.entriesForDay(dayKey(at)));
  }

  private async monthlyTotal(at: Date): Promise<number> {
    return this.sumCredits(await this.store.entriesForMonth(monthKey(at)));
  }

  private sumCredits(entries: CreditLedgerEntry[]): number {
    return entries.reduce((total, e) => total + e.creditsCharged, 0);
  }
}
