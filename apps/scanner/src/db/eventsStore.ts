import type { Db } from "./client.js";
import { events } from "./schema.js";
import type { OddsApiEvent } from "../api/types.js";

/**
 * Upserts events discovered via the free /events endpoint. Only the fields
 * The Odds API can tell us about are touched — closing_captured_at,
 * missed_close, settled_at, winner are owned by other parts of the
 * pipeline and must never be clobbered by a routine discovery refresh.
 */
export async function upsertEvents(db: Db, apiEvents: OddsApiEvent[]): Promise<void> {
  for (const e of apiEvents) {
    const commenceTime = new Date(e.commence_time);
    await db
      .insert(events)
      .values({
        eventId: e.id,
        sportKey: e.sport_key,
        homeTeam: e.home_team,
        awayTeam: e.away_team,
        commenceTime,
      })
      .onConflictDoUpdate({
        target: events.eventId,
        set: {
          sportKey: e.sport_key,
          homeTeam: e.home_team,
          awayTeam: e.away_team,
          commenceTime,
        },
      });
  }
}
