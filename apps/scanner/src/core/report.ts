import type { BurnRate } from "../credit/types.js";

// Validation harness spec (prompt.md "Validation harness (Phase 2, not
// later)") and its pre-committed decision rule: if after 300+ graded
// signals the beat-close rate is below 52%, or mean CLV is negative, the
// approach has failed — full stop. This module renders that verdict so it
// cannot be rationalized away: no hedging copy, no alternative metrics
// offered as consolation when the number is bad.

export const MIN_SAMPLE_FOR_VERDICT = 300;
export const BEAT_CLOSE_THRESHOLD_PCT = 52;

export interface GradedSignalRow {
  sportKey: string;
  bookmaker: string;
  evPct: number;
  clvPct: number;
  beatClose: boolean;
}

export interface SignalListingRow {
  eventId: string;
  commenceTime: string;
  isInPlay: boolean;
  bookmaker: string;
  outcome: string;
  evPct: number;
  nBooksInConsensus: number;
  consensusFairProb: number;
  consensusRawSum: number;
}

export interface ExclusionBreakdownRow {
  reason: string;
  count: number;
}

export interface ReportInput {
  gradedSignals: GradedSignalRow[];
  ungradedSignalCount: number;
  missedCloseCount: number;
  creditBurn: BurnRate;
  monthlyQuota: number;
  dbSizeBytes: number | null;
  dbPlanLimitBytes: number | null;
  topSignals: SignalListingRow[];
  exclusionBreakdown: ExclusionBreakdownRow[];
}

export interface GroupStat {
  count: number;
  beatCloseRatePct: number;
  meanClvPct: number;
}

export interface EvBucket {
  label: string;
  count: number;
  meanClvPct: number;
}

export type Verdict = "PASS" | "FAIL" | "INSUFFICIENT_SAMPLE";

export interface ReportOutput {
  verdict: Verdict;
  totalGraded: number;
  beatCloseRatePct: number;
  meanClvPct: number;
  medianClvPct: number;
  bySport: Record<string, GroupStat>;
  byBookmaker: Record<string, GroupStat>;
  evVsClvBuckets: EvBucket[];
  creditBurn: BurnRate;
  monthlyQuota: number;
  missedCloseCount: number;
  ungradedSignalCount: number;
  dbSizeBytes: number | null;
  dbPlanLimitBytes: number | null;
  topSignals: SignalListingRow[];
  exclusionBreakdown: ExclusionBreakdownRow[];
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function beatCloseRate(rows: GradedSignalRow[]): number {
  if (rows.length === 0) return 0;
  return (rows.filter((r) => r.beatClose).length / rows.length) * 100;
}

function groupBy<K extends string>(rows: GradedSignalRow[], key: (r: GradedSignalRow) => K): Record<K, GroupStat> {
  const groups = new Map<K, GradedSignalRow[]>();
  for (const row of rows) {
    const k = key(row);
    const existing = groups.get(k);
    if (existing) existing.push(row);
    else groups.set(k, [row]);
  }
  const result = {} as Record<K, GroupStat>;
  for (const [k, groupRows] of groups) {
    result[k] = {
      count: groupRows.length,
      beatCloseRatePct: beatCloseRate(groupRows),
      meanClvPct: mean(groupRows.map((r) => r.clvPct)),
    };
  }
  return result;
}

const EV_BUCKETS: { label: string; min: number; max: number }[] = [
  { label: "2-3%", min: 2, max: 3 },
  { label: "3-5%", min: 3, max: 5 },
  { label: "5-10%", min: 5, max: 10 },
  { label: "10%+", min: 10, max: Infinity },
];

function bucketEvVsClv(rows: GradedSignalRow[]): EvBucket[] {
  return EV_BUCKETS.map(({ label, min, max }) => {
    const inBucket = rows.filter((r) => r.evPct >= min && r.evPct < max);
    return { label, count: inBucket.length, meanClvPct: mean(inBucket.map((r) => r.clvPct)) };
  });
}

function decideVerdict(totalGraded: number, beatCloseRatePct: number, meanClvPct: number): Verdict {
  if (totalGraded < MIN_SAMPLE_FOR_VERDICT) return "INSUFFICIENT_SAMPLE";
  return beatCloseRatePct < BEAT_CLOSE_THRESHOLD_PCT || meanClvPct < 0 ? "FAIL" : "PASS";
}

export function computeReport(input: ReportInput): ReportOutput {
  const { gradedSignals } = input;
  const beatCloseRatePct = beatCloseRate(gradedSignals);
  const meanClvPct = mean(gradedSignals.map((r) => r.clvPct));
  const medianClvPct = median(gradedSignals.map((r) => r.clvPct));

  return {
    verdict: decideVerdict(gradedSignals.length, beatCloseRatePct, meanClvPct),
    totalGraded: gradedSignals.length,
    beatCloseRatePct,
    meanClvPct,
    medianClvPct,
    bySport: groupBy(gradedSignals, (r) => r.sportKey),
    byBookmaker: groupBy(gradedSignals, (r) => r.bookmaker),
    evVsClvBuckets: bucketEvVsClv(gradedSignals),
    creditBurn: input.creditBurn,
    monthlyQuota: input.monthlyQuota,
    missedCloseCount: input.missedCloseCount,
    ungradedSignalCount: input.ungradedSignalCount,
    dbSizeBytes: input.dbSizeBytes,
    dbPlanLimitBytes: input.dbPlanLimitBytes,
    topSignals: input.topSignals,
    exclusionBreakdown: input.exclusionBreakdown,
  };
}
