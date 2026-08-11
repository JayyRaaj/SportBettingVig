import { loadEnv } from "../config/loadEnv.js";
loadEnv();

import { createDb } from "../db/client.js";
import { PgCreditStore } from "../db/pgCreditStore.js";
import {
  fetchDbSizeBytes,
  fetchGradedSignals,
  fetchLatestExclusionBreakdown,
  fetchMissedCloseCount,
  fetchSignalsView,
} from "../db/reportStore.js";
import { CreditGuard } from "../credit/creditGuard.js";
import { computeReport, MIN_SAMPLE_FOR_VERDICT, BEAT_CLOSE_THRESHOLD_PCT, type ReportOutput } from "../core/report.js";

function pct(n: number): string {
  return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null) return "unknown";
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Renders the validation harness (prompt.md "Validation harness (Phase 2,
 * not later)"). The verdict line is deliberately first, largest, and
 * unhedged — this report exists to answer one question honestly, not to
 * soften a bad number.
 */
function render(report: ReportOutput): string {
  const lines: string[] = [];

  lines.push("=".repeat(60));
  if (report.verdict === "INSUFFICIENT_SAMPLE") {
    lines.push(
      `VERDICT: NOT YET DECIDABLE (${report.totalGraded}/${MIN_SAMPLE_FOR_VERDICT} graded signals)`,
    );
  } else if (report.verdict === "FAIL") {
    lines.push("VERDICT: FAILED — approach does not beat the closing line. Stop.");
  } else {
    lines.push("VERDICT: PASS — signal is beating the closing line at 300+ graded signals.");
  }
  lines.push("=".repeat(60));
  lines.push("");
  lines.push(`% BEATING CLOSING LINE: ${report.beatCloseRatePct.toFixed(1)}%  (threshold: ${BEAT_CLOSE_THRESHOLD_PCT}%)`);
  lines.push(`Mean CLV%:   ${pct(report.meanClvPct)}`);
  lines.push(`Median CLV%: ${pct(report.medianClvPct)}`);
  lines.push(`Graded signals: ${report.totalGraded}  |  Ungraded (game not yet closed): ${report.ungradedSignalCount}`);
  lines.push("");

  lines.push("-- By sport --");
  for (const [sportKey, stat] of Object.entries(report.bySport)) {
    lines.push(`  ${sportKey}: ${stat.count} signals, ${stat.beatCloseRatePct.toFixed(1)}% beat close, mean CLV ${pct(stat.meanClvPct)}`);
  }
  lines.push("");

  lines.push("-- By bookmaker --");
  for (const [bookmaker, stat] of Object.entries(report.byBookmaker)) {
    lines.push(`  ${bookmaker}: ${stat.count} signals, ${stat.beatCloseRatePct.toFixed(1)}% beat close, mean CLV ${pct(stat.meanClvPct)}`);
  }
  lines.push("");

  lines.push("-- EV% at flag time vs. realized CLV% --");
  for (const bucket of report.evVsClvBuckets) {
    lines.push(`  ${bucket.label}: n=${bucket.count}, mean realized CLV ${pct(bucket.meanClvPct)}`);
  }
  lines.push("");

  lines.push("-- Credit burn --");
  lines.push(`  Today: ${report.creditBurn.todayCredits} | Month-to-date: ${report.creditBurn.monthCreditsSoFar} / ${report.monthlyQuota}`);
  lines.push(`  Daily average: ${report.creditBurn.dailyAverage.toFixed(1)} | Projected month-end: ${report.creditBurn.projectedMonthEnd.toFixed(0)}`);
  lines.push("");

  lines.push(`Missed closing captures: ${report.missedCloseCount}`);
  lines.push(
    `Database size: ${formatBytes(report.dbSizeBytes)}` +
      (report.dbPlanLimitBytes ? ` / ${formatBytes(report.dbPlanLimitBytes)}` : ""),
  );
  lines.push("");

  lines.push("-- Signals by exclusion reason (most recent replay/live run) --");
  if (report.exclusionBreakdown.length === 0) {
    lines.push("  (none recorded)");
  } else {
    for (const { reason, count } of report.exclusionBreakdown) {
      lines.push(`  ${reason}: ${count}`);
    }
  }
  lines.push("");

  lines.push(`-- Top signals by EV% (event_id / commence_time / is_in_play surfaced per FIX 5) --`);
  if (report.topSignals.length === 0) {
    lines.push("  (none)");
  } else {
    for (const s of report.topSignals) {
      lines.push(
        `  ${s.eventId} ${s.bookmaker}/${s.outcome} ev=${pct(s.evPct)} n_books=${s.nBooksInConsensus} ` +
          `commence=${s.commenceTime} in_play=${s.isInPlay} raw_sum=${s.consensusRawSum.toFixed(4)}`,
      );
    }
  }

  return lines.join("\n");
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var ${name}`);
  return value;
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL_READONLY ?? requireEnv("DATABASE_URL");
  const db = createDb(databaseUrl);

  const dailyCeiling = Number(process.env.CREDIT_DAILY_CEILING ?? 60);
  const closingReserve = Number(process.env.CREDIT_CLOSING_RESERVE ?? 6);
  const monthlyQuota = Number(process.env.CREDIT_MONTHLY_QUOTA ?? 500);
  const creditGuard = new CreditGuard({ dailyCeiling, closingReserve, monthlyQuota }, new PgCreditStore(db));

  const dbPlanLimitMb = process.env.DB_PLAN_LIMIT_MB ? Number(process.env.DB_PLAN_LIMIT_MB) : null;

  const [{ graded, ungradedCount }, missedCloseCount, creditBurn, dbSizeBytes, topSignals, exclusionBreakdown] =
    await Promise.all([
      fetchGradedSignals(db),
      fetchMissedCloseCount(db),
      creditGuard.getBurnRate(),
      fetchDbSizeBytes(db),
      fetchSignalsView(db),
      fetchLatestExclusionBreakdown(db),
    ]);

  const report = computeReport({
    gradedSignals: graded,
    ungradedSignalCount: ungradedCount,
    missedCloseCount,
    creditBurn,
    monthlyQuota,
    dbSizeBytes,
    dbPlanLimitBytes: dbPlanLimitMb ? dbPlanLimitMb * 1024 * 1024 : null,
    topSignals,
    exclusionBreakdown,
  });

  console.log(render(report));
  process.exit(0);
}

main().catch((err) => {
  console.error("[report] fatal:", err);
  process.exit(1);
});
