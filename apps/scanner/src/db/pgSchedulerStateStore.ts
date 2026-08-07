import { eq } from "drizzle-orm";
import type { Db } from "./client.js";
import { schedulerState } from "./schema.js";
import type { Phase1SportKey } from "../config/phase1.js";
import type { SchedulerSportState, SchedulerStateStore } from "../schedule/schedulerState.js";
import type { PollTier } from "../schedule/tiers.js";

/**
 * Postgres-backed SchedulerStateStore, persisting to `scheduler_state`.
 * Must survive process restarts (prompt.md "Deploy safety") — a Railway
 * redeploy landing inside a closing-capture window must not lose track of
 * when a sport was last polled.
 */
export class PgSchedulerStateStore implements SchedulerStateStore {
  constructor(private readonly db: Db) {}

  async get(sportKey: Phase1SportKey): Promise<SchedulerSportState | null> {
    const rows = await this.db
      .select()
      .from(schedulerState)
      .where(eq(schedulerState.sportKey, sportKey))
      .limit(1);

    const row = rows[0];
    if (!row) return null;

    return {
      sportKey: row.sportKey as Phase1SportKey,
      lastPolledAt: row.lastPolledAt,
      lastTier: row.lastTier as PollTier,
    };
  }

  async set(state: SchedulerSportState): Promise<void> {
    await this.db
      .insert(schedulerState)
      .values({
        sportKey: state.sportKey,
        lastPolledAt: state.lastPolledAt,
        lastTier: state.lastTier,
      })
      .onConflictDoUpdate({
        target: schedulerState.sportKey,
        set: { lastPolledAt: state.lastPolledAt, lastTier: state.lastTier },
      });
  }
}
