// Polling cadence table from prompt.md "Tiered polling schedule". Boundaries
// are treated as (lower, upper] going from farthest-out to soonest, e.g.
// exactly 6h-to-start falls in the 30min tier, not the 120min one.

export type PollTier = "dormant" | "far" | "mid" | "near" | "final" | "started";

export interface TierResult {
  tier: PollTier;
  /** Minutes between polls at this tier; null means "do not poll". */
  intervalMinutes: number | null;
}

const HOUR_MS = 60 * 60 * 1000;
const MIN_MS = 60 * 1000;

export const FINAL_TIER_INTERVAL_MINUTES = 3;

export function tierForTimeToStart(msToStart: number): TierResult {
  if (msToStart <= 0) return { tier: "started", intervalMinutes: null };
  if (msToStart > 12 * HOUR_MS) return { tier: "dormant", intervalMinutes: null };
  if (msToStart > 6 * HOUR_MS) return { tier: "far", intervalMinutes: 120 };
  if (msToStart > 2 * HOUR_MS) return { tier: "mid", intervalMinutes: 30 };
  if (msToStart > 20 * MIN_MS) return { tier: "near", intervalMinutes: 10 };
  return { tier: "final", intervalMinutes: FINAL_TIER_INTERVAL_MINUTES };
}
