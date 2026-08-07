import type { Phase1SportKey } from "../config/phase1.js";
import type { PollTier } from "./tiers.js";

// Mirrors the `scheduler_state` table (prompt.md "Data model"). Must be
// persisted to Postgres, not memory — a Railway restart landing inside a
// closing-capture window must not reset this (prompt.md "Deploy safety").

export interface SchedulerSportState {
  sportKey: Phase1SportKey;
  lastPolledAt: Date;
  lastTier: PollTier;
}

export interface SchedulerStateStore {
  get(sportKey: Phase1SportKey): Promise<SchedulerSportState | null>;
  set(state: SchedulerSportState): Promise<void>;
}

/** In-memory implementation for tests and local dev only — see warning above. */
export class MemorySchedulerStateStore implements SchedulerStateStore {
  private readonly state = new Map<Phase1SportKey, SchedulerSportState>();

  async get(sportKey: Phase1SportKey): Promise<SchedulerSportState | null> {
    return this.state.get(sportKey) ?? null;
  }

  async set(state: SchedulerSportState): Promise<void> {
    this.state.set(state.sportKey, state);
  }
}
