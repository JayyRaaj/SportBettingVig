import { and, desc, eq, inArray, lte } from "drizzle-orm";
import type { Db } from "./client.js";
import { snapshots } from "./schema.js";
import type { OddsApiOddsEvent } from "../api/types.js";
import { PHASE1_MARKETS } from "../config/phase1.js";
import { isInPlay } from "../core/inPlay.js";

export interface SnapshotRow {
  capturedAt: Date;
  eventId: string;
  bookmaker: string;
  market: string;
  outcome: string;
  priceDecimal: number;
  bookOverround: number;
  creditsCharged: number;
  isInPlay: boolean;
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
    const eventIsInPlay = isInPlay(capturedAt, new Date(event.commence_time));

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
            isInPlay: eventIsInPlay,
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

const CONTINUITY_POLL_COUNT = 3;

/**
 * FIX 4 continuity filter: a book must appear in each of the last 3
 * distinct snapshot polls for this event (up to and including
 * `upToCapturedAt`) to be eligible. Returns `null` when fewer than 3 polls
 * exist yet — there's no history to fail against, so the caller should skip
 * the continuity filter entirely rather than exclude everyone.
 */
export async function fetchRecentPollPresence(
  db: Db,
  eventId: string,
  upToCapturedAt: Date,
): Promise<Set<string> | null> {
  const recentPolls = await db
    .selectDistinct({ capturedAt: snapshots.capturedAt })
    .from(snapshots)
    .where(and(eq(snapshots.eventId, eventId), lte(snapshots.capturedAt, upToCapturedAt)))
    .orderBy(desc(snapshots.capturedAt))
    .limit(CONTINUITY_POLL_COUNT);

  if (recentPolls.length < CONTINUITY_POLL_COUNT) return null;
  const pollTimestamps = recentPolls.map((p) => p.capturedAt);

  const rows = await db
    .selectDistinct({ bookmaker: snapshots.bookmaker, capturedAt: snapshots.capturedAt })
    .from(snapshots)
    .where(and(eq(snapshots.eventId, eventId), inArray(snapshots.capturedAt, pollTimestamps)));

  const pollCountByBookmaker = new Map<string, number>();
  for (const row of rows) {
    pollCountByBookmaker.set(row.bookmaker, (pollCountByBookmaker.get(row.bookmaker) ?? 0) + 1);
  }

  const eligible = new Set<string>();
  for (const [bookmaker, count] of pollCountByBookmaker) {
    if (count === CONTINUITY_POLL_COUNT) eligible.add(bookmaker);
  }
  return eligible;
}
