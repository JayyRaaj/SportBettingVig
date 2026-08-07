import type { Db } from "./client.js";
import { snapshots } from "./schema.js";
import type { OddsApiOddsEvent } from "../api/types.js";
import { PHASE1_MARKETS } from "../config/phase1.js";

export interface SnapshotRow {
  capturedAt: Date;
  eventId: string;
  bookmaker: string;
  market: string;
  outcome: string;
  priceDecimal: number;
  bookOverround: number;
  creditsCharged: number;
}

const PHASE1_MARKET_KEYS: readonly string[] = PHASE1_MARKETS;

/**
 * Flattens one /odds response into snapshot rows, one per (bookmaker,
 * market, outcome). Pure function — no DB — so it's cheap to unit test.
 * overround = sum(1/price) across a market's outcomes (math spec section
 * 1); it's a property of the raw prices, not of the de-vig method, so it's
 * computed here at capture time rather than deferred to the Phase 2 math
 * engine.
 */
export function buildSnapshotRows(
  oddsEvents: OddsApiOddsEvent[],
  capturedAt: Date,
  creditsCharged: number,
): SnapshotRow[] {
  const rows: SnapshotRow[] = [];

  for (const event of oddsEvents) {
    for (const bookmaker of event.bookmakers) {
      for (const market of bookmaker.markets) {
        if (!PHASE1_MARKET_KEYS.includes(market.key)) continue;

        const overround = market.outcomes.reduce((sum, o) => sum + 1 / o.price, 0);

        for (const outcome of market.outcomes) {
          rows.push({
            capturedAt,
            eventId: event.id,
            bookmaker: bookmaker.key,
            market: market.key,
            outcome: outcome.name,
            priceDecimal: outcome.price,
            bookOverround: overround,
            creditsCharged,
          });
        }
      }
    }
  }

  return rows;
}

/** Append-only insert. Snapshots are immutable — never update or delete a row here. */
export async function insertSnapshots(db: Db, rows: SnapshotRow[]): Promise<void> {
  if (rows.length === 0) return;
  await db.insert(snapshots).values(rows);
}
