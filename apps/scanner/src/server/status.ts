import { count, countDistinct, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { events, snapshots } from "../db/schema.js";
import { CreditGuard } from "../credit/creditGuard.js";
import type { BurnRate } from "../credit/types.js";
import { PHASE1_SPORT_KEYS, type Phase1SportKey } from "../config/phase1.js";
import type { SchedulerStateStore } from "../schedule/schedulerState.js";

export interface StatusSnapshot {
  generatedAt: string;
  events: { total: number; missedClose: number };
  snapshots: { total: number; distinctBookmakers: number };
  creditBurn: BurnRate;
  schedulerState: { sportKey: Phase1SportKey; lastPolledAt: string | null; lastTier: string | null }[];
}

/**
 * Read-only rollup for ops monitoring (not the Phase 3 dashboard — this is
 * just enough to answer "is the Phase 1 validation run healthy" without
 * needing SSH access). Only ever reads; never writes and never calls the
 * odds API, per prompt.md's constraint on the HTTP server.
 */
export async function getStatusSnapshot(
  db: Db,
  creditGuard: CreditGuard,
  schedulerStateStore: SchedulerStateStore,
): Promise<StatusSnapshot> {
  const [eventTotal] = await db.select({ value: count() }).from(events);
  const [missedCloseTotal] = await db
    .select({ value: count() })
    .from(events)
    .where(eq(events.missedClose, true));
  const [snapshotTotal] = await db.select({ value: count() }).from(snapshots);
  const [bookmakerTotal] = await db
    .select({ value: countDistinct(snapshots.bookmaker) })
    .from(snapshots);

  const creditBurn = await creditGuard.getBurnRate();

  const schedulerState = await Promise.all(
    PHASE1_SPORT_KEYS.map(async (sportKey) => {
      const state = await schedulerStateStore.get(sportKey);
      return {
        sportKey,
        lastPolledAt: state?.lastPolledAt.toISOString() ?? null,
        lastTier: state?.lastTier ?? null,
      };
    }),
  );

  return {
    generatedAt: new Date().toISOString(),
    events: { total: eventTotal?.value ?? 0, missedClose: missedCloseTotal?.value ?? 0 },
    snapshots: { total: snapshotTotal?.value ?? 0, distinctBookmakers: bookmakerTotal?.value ?? 0 },
    creditBurn,
    schedulerState,
  };
}
