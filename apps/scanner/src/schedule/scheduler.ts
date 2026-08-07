import { PHASE1_SPORT_KEYS, type Phase1SportKey } from "../config/phase1.js";
import type { CallReason } from "../credit/types.js";
import { FINAL_TIER_INTERVAL_MINUTES, tierForTimeToStart, type PollTier } from "./tiers.js";
import type { SchedulerStateStore } from "./schedulerState.js";

const MIN_MS = 60 * 1000;

export interface DueSport {
  sportKey: Phase1SportKey;
  tier: PollTier;
  /**
   * "closing_capture" for the single poll window right before the nearest
   * game starts (routes through CreditGuard's protected reserve so it can't
   * be starved by ordinary polling); "poll" otherwise.
   */
  reason: CallReason;
  msToNearestStart: number;
}

/**
 * Runs once per 60s scheduler tick (prompt.md "single scheduler tick every
 * 60 seconds", not per-event timers). For each Phase 1 sport, looks at the
 * soonest not-yet-started game and decides whether that sport is due for an
 * /odds poll under the tiered schedule.
 *
 * upcomingCommenceTimes should come from the free /events endpoint and only
 * needs each sport's future commence_time values — this function makes no
 * network calls itself.
 */
export async function evaluateTick(
  now: Date,
  upcomingCommenceTimes: ReadonlyMap<Phase1SportKey, readonly Date[]>,
  stateStore: SchedulerStateStore,
): Promise<DueSport[]> {
  const due: DueSport[] = [];

  for (const sportKey of PHASE1_SPORT_KEYS) {
    const commenceTimes = upcomingCommenceTimes.get(sportKey) ?? [];
    const future = commenceTimes.filter((t) => t.getTime() > now.getTime());
    if (future.length === 0) continue;

    const nearest = future.reduce((soonest, t) => (t < soonest ? t : soonest));
    const msToNearestStart = nearest.getTime() - now.getTime();
    const { tier, intervalMinutes } = tierForTimeToStart(msToNearestStart);
    if (intervalMinutes == null) continue; // dormant (>12h out) or already started

    const state = await stateStore.get(sportKey);
    const dueForPoll =
      state == null || now.getTime() - state.lastPolledAt.getTime() >= intervalMinutes * MIN_MS;
    if (!dueForPoll) continue;

    const reason: CallReason =
      msToNearestStart <= FINAL_TIER_INTERVAL_MINUTES * MIN_MS ? "closing_capture" : "poll";

    due.push({ sportKey, tier, reason, msToNearestStart });
  }

  return due;
}

export async function markPolled(
  stateStore: SchedulerStateStore,
  sportKey: Phase1SportKey,
  tier: PollTier,
  at: Date,
): Promise<void> {
  await stateStore.set({ sportKey, lastPolledAt: at, lastTier: tier });
}
