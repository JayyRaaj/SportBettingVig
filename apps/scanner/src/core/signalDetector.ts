import type { OddsApiOddsEvent } from "../api/types.js";
import { PHASE1_MARKETS } from "../config/phase1.js";
import { devigBook, type DevigMethod } from "./devig.js";
import { buildConsensus, type ConsensusBookInput } from "./consensus.js";
import { calculateEv, calculateKelly, EV_FLAG_THRESHOLD_PCT } from "./ev.js";

const PHASE1_MARKET_KEYS: readonly string[] = PHASE1_MARKETS;

export interface SignalRow {
  detectedAt: Date;
  eventId: string;
  bookmaker: string;
  outcome: string;
  bookDecimal: number;
  consensusFairProb: number;
  nBooksInConsensus: number;
  evPct: number;
  kellyUsed: number;
  devigMethod: DevigMethod;
}

/**
 * De-vigs every book in one /odds response, builds per-outcome consensus
 * (excluding the evaluated book, per math spec section 2), and emits a
 * SignalRow for every (event, book, outcome) that clears EV_FLAG_THRESHOLD_PCT.
 * Pure function operating on a single poll's response — no DB reads, so a
 * signal is always evaluated against the books actually seen in that call.
 */
export function detectSignals(
  oddsEvents: OddsApiOddsEvent[],
  detectedAt: Date,
  devigMethod: DevigMethod = "power",
  flagThresholdPct: number = EV_FLAG_THRESHOLD_PCT,
): SignalRow[] {
  const rows: SignalRow[] = [];

  for (const event of oddsEvents) {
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

    // Evaluate every (bookmaker, outcome) pair actually quoted this poll.
    const seen = new Set<string>();
    for (const input of consensusInputs) {
      const key = `${input.bookmaker}|${input.outcome}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const consensus = buildConsensus(consensusInputs, input.bookmaker, input.outcome);
      if (consensus.outcome !== "ok") continue;

      const bookDecimal = priceByBookOutcome.get(key)!;
      const { evPct } = calculateEv(consensus.fairProb, bookDecimal);
      if (evPct < flagThresholdPct) continue;

      rows.push({
        detectedAt,
        eventId: event.id,
        bookmaker: input.bookmaker,
        outcome: input.outcome,
        bookDecimal,
        consensusFairProb: consensus.fairProb,
        nBooksInConsensus: consensus.nBooks,
        evPct,
        kellyUsed: calculateKelly(consensus.fairProb, bookDecimal),
        devigMethod,
      });
    }
  }

  return rows;
}
