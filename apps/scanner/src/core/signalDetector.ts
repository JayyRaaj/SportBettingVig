import type { OddsApiOddsEvent } from "../api/types.js";
import { PHASE1_MARKETS } from "../config/phase1.js";
import { canonicalizeBookmaker } from "../config/bookEntityMap.js";
import { devigBook, type DevigMethod } from "./devig.js";
import { applyBookEligibility, type ExclusionRecord } from "./bookEligibility.js";
import { buildConsensus, RAW_SUM_DRIFT_WARNING_THRESHOLD, type ConsensusBookInput } from "./consensus.js";
import { calculateEv, calculateKelly, EV_FLAG_THRESHOLD_PCT } from "./ev.js";
import { isInPlay } from "./inPlay.js";

const PHASE1_MARKET_KEYS: readonly string[] = PHASE1_MARKETS;

export interface SignalRow {
  detectedAt: Date;
  eventId: string;
  bookmaker: string;
  outcome: string;
  bookDecimal: number;
  consensusFairProb: number;
  consensusRawProb: number;
  consensusRawSum: number;
  nBooksInConsensus: number;
  evPct: number;
  kellyUsed: number;
  devigMethod: DevigMethod;
}

export interface DetectSignalsResult {
  rows: SignalRow[];
  exclusions: (ExclusionRecord & { eventId: string })[];
}

/**
 * De-vigs every book in one /odds response, applies the FIX 4 eligibility
 * pipeline, builds renormalized per-outcome consensus (excluding the
 * evaluated book, per math spec section 2), and emits a SignalRow for every
 * (event, book, outcome) that clears EV_FLAG_THRESHOLD_PCT. Events that have
 * already started (FIX 1) are skipped entirely — in-play odds never reach
 * this pipeline. Pure function operating on a single poll's response plus
 * caller-supplied continuity history — no DB reads of its own, so a signal
 * is always evaluated against the books actually seen in that call.
 */
export function detectSignals(
  oddsEvents: OddsApiOddsEvent[],
  detectedAt: Date,
  devigMethod: DevigMethod = "power",
  flagThresholdPct: number = EV_FLAG_THRESHOLD_PCT,
  continuityEligibleByEvent: ReadonlyMap<string, ReadonlySet<string>> | null = null,
  logger: Pick<Console, "warn"> = console,
): DetectSignalsResult {
  const rows: SignalRow[] = [];
  const exclusions: (ExclusionRecord & { eventId: string })[] = [];

  for (const event of oddsEvents) {
    if (isInPlay(detectedAt, new Date(event.commence_time))) continue;

    // Build per-book de-vig results and a flat consensus input list, keyed
    // by (bookmaker, outcome) for direct price lookup below.
    const consensusInputs: ConsensusBookInput[] = [];
    const priceByBookOutcome = new Map<string, number>();

    for (const bookmaker of event.bookmakers) {
      const market = bookmaker.markets.find((m) => PHASE1_MARKET_KEYS.includes(m.key));
      if (!market) continue;

      const quotes = market.outcomes.map((o) => ({ outcome: o.name, priceDecimal: o.price }));
      const deviged = devigBook(quotes, devigMethod);

      for (const outcome of market.outcomes) {
        priceByBookOutcome.set(`${bookmaker.key}|${outcome.name}`, outcome.price);
        consensusInputs.push({
          bookmaker: bookmaker.key,
          outcome: outcome.name,
          priceDecimal: outcome.price,
          fairProb: deviged.fairProbByOutcome[outcome.name]!,
          overround: deviged.overround,
        });
      }
    }

    const continuityEligible = continuityEligibleByEvent?.get(event.id) ?? null;
    const eligibility = applyBookEligibility(consensusInputs, continuityEligible);
    for (const exclusion of eligibility.exclusions) {
      exclusions.push({ ...exclusion, eventId: event.id });
    }

    // Evaluate every (bookmaker, outcome) pair actually quoted this poll —
    // including books the eligibility pipeline excluded from voting, so we
    // can still (correctly) refuse to flag a signal for a book that's
    // itself a frozen/erroneous line.
    const seen = new Set<string>();
    for (const input of consensusInputs) {
      const key = `${input.bookmaker}|${input.outcome}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const canonicalInput = canonicalizeBookmaker(input.bookmaker);
      const wasExcluded = eligibility.exclusions.some(
        (e) => e.bookmaker === canonicalInput && e.outcome === input.outcome,
      );
      if (wasExcluded) continue;

      const consensus = buildConsensus(eligibility.eligibleByOutcome, input.bookmaker);
      if (consensus.status !== "ok") continue;
      const outcomeConsensus = consensus.perOutcome[input.outcome];
      if (!outcomeConsensus) continue;

      if (Math.abs(consensus.rawSum - 1) > RAW_SUM_DRIFT_WARNING_THRESHOLD) {
        logger.warn(
          `[consensus] ${event.id} raw_sum=${consensus.rawSum.toFixed(4)} deviates from 1.0 by more than ` +
            `${RAW_SUM_DRIFT_WARNING_THRESHOLD} — books disagree more than expected.`,
        );
      }

      const bookDecimal = priceByBookOutcome.get(key)!;
      const { evPct } = calculateEv(outcomeConsensus.fairProb, bookDecimal);
      if (evPct < flagThresholdPct) continue;

      rows.push({
        detectedAt,
        eventId: event.id,
        bookmaker: input.bookmaker,
        outcome: input.outcome,
        bookDecimal,
        consensusFairProb: outcomeConsensus.fairProb,
        consensusRawProb: outcomeConsensus.rawProb,
        consensusRawSum: consensus.rawSum,
        nBooksInConsensus: outcomeConsensus.nBooks,
        evPct,
        kellyUsed: calculateKelly(outcomeConsensus.fairProb, bookDecimal),
        devigMethod,
      });
    }
  }

  return { rows, exclusions };
}
